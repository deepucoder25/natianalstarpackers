<?php

namespace App\Libraries;

/**
 * Carries what was added in the admin panel of the computer that builds the website to the server.
 * The build writes one file (export); the server reads it at the first visit after an upload (sync).
 * Enquiries, admins, unpublished posts and email addresses never leave the computer.
 */
final class Content
{
    /** Inside site-app. The first line keeps the text private even where PHP files can be opened. */
    private const FILE = 'content-data.php';
    private const GUARD = "<?php exit; ?>\n";

    /** Writes the content into a finished release folder, together with the pictures and videos. */
    public static function export(string $release): int
    {
        $db = Db::instance();
        $items = [];
        $files = [];
        $add = static function (string $table, array $key, array $row, array $refs = []) use (&$items): void {
            $items[] = ['table' => $table, 'key' => $key, 'row' => $row] + ($refs ? ['refs' => $refs] : []);
        };

        foreach ($db->all('SELECT * FROM media ORDER BY id') as $m) {
            $add('media', $m['filename'] ? ['filename' => $m['filename']] : ['url' => $m['url']],
                self::only($m, ['kind', 'alt', 'caption', 'width', 'height', 'size_bytes', 'created_at', 'gallery']));
            $files[] = $m['filename'];
        }
        foreach ($db->all('SELECT * FROM blog_categories ORDER BY id') as $c) {
            $add('blog_categories', ['slug' => $c['slug']], ['name' => $c['name']]);
        }
        foreach ($db->all("SELECT b.*, c.slug AS category, m.filename AS image FROM blogs b LEFT JOIN blog_categories c ON c.id = b.category_id
            LEFT JOIN media m ON m.id = b.featured_media_id WHERE b.status = 'published' ORDER BY b.id") as $b) {
            $add('blogs', ['slug' => $b['slug']], ['body_md' => self::links($b['body_md'])] + self::only($b,
                ['title', 'excerpt', 'meta_title', 'meta_description', 'status', 'published_at', 'created_at', 'updated_at']),
                ['category' => $b['category'], 'image' => $b['image']]);
        }
        foreach ($db->all("SELECT * FROM reviews WHERE status = 'approved' ORDER BY id") as $r) {
            $add('reviews', self::only($r, ['created_at', 'author']),
                self::only($r, ['rating', 'body', 'source', 'review_date', 'status', 'city', 'photo']));
            $files[] = $r['photo'];
        }
        foreach ($db->all('SELECT * FROM redirects ORDER BY id') as $r) {
            $add('redirects', ['from_path' => $r['from_path']], self::only($r, ['to_path', 'status_code']));
        }
        foreach ($db->all("SELECT * FROM settings WHERE `key` = 'site'") as $s) {
            $add('settings', ['key' => 'site'], self::only($s, ['value', 'updated_at']));
        }

        // "schema" changes the file when the tables change, so the server updates its tables too.
        $data = ['schema' => md5_file(__DIR__ . '/Schema.php') . md5_file(ROOTPATH . 'app/Database/schema.sql'), 'items' => $items];
        $release = rtrim($release, '/\\');
        file_put_contents("{$release}/site-app/" . self::FILE, self::GUARD
            . json_encode($data, JSON_HEX_TAG | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));

        $target = "{$release}/api/v1/media/file";
        is_dir($target) || mkdir($target, 0755, true);
        foreach (array_filter($files) as $name) {
            // The picture and its smaller copies.
            foreach (glob(Files::uploadDir() . '/' . explode('.', $name)[0] . '*') as $file) {
                copy($file, $target . '/' . basename($file));
            }
        }

        return count($items);
    }

    private static function only(array $row, array $columns): array
    {
        return array_intersect_key($row, array_flip($columns));
    }

    /** Posts written here link to this computer (http://localhost:4321/...). On the server they must point to the website. */
    private static function links(string $text): string
    {
        $site = rtrim((string) Vp::config('siteUrl'), '/');
        $folder = preg_quote(rtrim((string) parse_url($site, PHP_URL_PATH), '/'), '#');
        $here = 'https?://(?:localhost|127\.0\.0\.1)(?::\d+)?(?:' . $folder . ')?/';
        // A video needs the full address; see Markdown::render.
        $text = preg_replace("#(<video src=\"){$here}#i", '${1}' . $site . '/', $text);

        return preg_replace("#{$here}#i", '/', $text);
    }

    /**
     * On the server: brings in new content after an upload, and creates the database if there is none.
     * Only items changed on the computer since the last time are touched, so enquiries, reviews from visitors
     * and anything added or edited in the admin panel of the server stay as they are.
     *
     * @return bool whether the content of the upload is in the database
     */
    public static function sync(): bool
    {
        // "npm start" serves the release with the database of this computer, which has everything already.
        if (! defined('SITE_RELEASE') || getenv('DATABASE_PATH') !== false || ! is_file(ROOTPATH . self::FILE)) {
            return false;
        }

        try {
            $source = (string) file_get_contents(ROOTPATH . self::FILE);
            $version = md5($source);
            if (is_file(ROOTPATH . 'config.local.php') && self::setting('content_version') === $version) {
                return true;
            }
            $data = json_decode(substr($source, strlen(self::GUARD)), true);
            // Still uploading. An empty list is more likely a mistake than a wish to delete everything.
            if (empty($data['items'])) {
                return false;
            }
            $lock = fopen(WRITEPATH . 'content.lock', 'c');
            if (! $lock || ! flock($lock, LOCK_EX)) {
                return false;
            }
            try {
                if (! is_file(ROOTPATH . 'config.local.php')) {
                    Vp::save(self::builtInDatabase());
                }
                Schema::migrate();
                // Another visitor may have done it while this one waited.
                if (self::setting('content_version') !== $version) {
                    Db::instance()->tx(static fn () => self::apply($data['items'], $version));
                }
            } finally {
                flock($lock, LOCK_UN);
            }

            return true;
        } catch (\Throwable $e) {
            log_message('error', 'Content of the upload could not be read: ' . $e);

            return false;
        }
    }

    /** A name nobody can guess, in case the web server would hand out the file. */
    public static function builtInDatabase(): array
    {
        return ['dbDriver' => 'sqlite', 'databasePath' => 'writable/' . bin2hex(random_bytes(16)) . '.sqlite'];
    }

    private static function setting(string $key): ?string
    {
        try {
            return Db::instance()->get('SELECT value FROM settings WHERE `key` = ?', $key)['value'] ?? null;
        } catch (\CodeIgniter\Database\Exceptions\DatabaseException) {
            return null; // No tables yet.
        }
    }

    private static function apply(array $items, string $version): void
    {
        $db = Db::instance();
        $before = json_decode(self::setting('content_items') ?? '', true) ?: [];
        $now = [];
        foreach ($items as $item) {
            $id = json_encode([$item['table'], $item['key']], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            $now[$id] = md5(json_encode($item));
            if (($before[$id] ?? '') !== $now[$id]) {
                self::write($item);
            }
        }
        foreach (array_keys(array_diff_key($before, $now)) as $id) {
            [$table, $key] = json_decode($id, true);
            [$where, $values] = self::where($key);
            $db->run("DELETE FROM {$table} WHERE {$where}", ...$values);
            if ($table === 'media' && isset($key['filename'])) {
                Files::delete($key['filename']);
            }
        }
        foreach (['content_items' => json_encode($now), 'content_version' => $version] as $key => $value) {
            $db->run('DELETE FROM settings WHERE `key` = ?', $key);
            $db->insert('settings', ['key' => $key, 'value' => $value, 'updated_at' => Vp::now()]);
        }
    }

    private static function write(array $item): void
    {
        $db = Db::instance();
        ['table' => $table, 'key' => $key, 'row' => $row] = $item;
        if (isset($item['refs'])) {
            $row['category_id'] = $db->get('SELECT id FROM blog_categories WHERE slug = ?', $item['refs']['category'])['id'] ?? null;
            $row['featured_media_id'] = $db->get('SELECT id FROM media WHERE filename = ?', $item['refs']['image'])['id'] ?? null;
        }
        [$where, $values] = self::where($key);
        if ($db->get("SELECT 1 FROM {$table} WHERE {$where}", ...$values)) {
            $set = implode(', ', array_map(static fn ($c) => "`{$c}` = ?", array_keys($row)));
            $db->run("UPDATE {$table} SET {$set} WHERE {$where}", ...array_values($row), ...$values);
        } else {
            $db->insert($table, $key + $row);
        }
    }

    /** @return array{0:string,1:list<string>} */
    private static function where(array $key): array
    {
        return [implode(' AND ', array_map(static fn ($c) => "`{$c}` = ?", array_keys($key))), array_values($key)];
    }
}
