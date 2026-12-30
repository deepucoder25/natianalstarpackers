<?php

namespace App\Libraries;

/** Loads page text from content/*.md. Only supplied or general information belongs there. */
final class Seeder
{
    /** Format: "key: value" header, "---", intro, "## Section" blocks, then "## FAQ" with "### Question" blocks. */
    public static function parsePage(string $source): array
    {
        [$meta, $rest] = self::split($source);
        foreach (['title', 'metaTitle', 'metaDescription'] as $field) {
            if (empty($meta[$field])) {
                throw new ApiError(400, "Content file is missing \"{$field}\"");
            }
        }
        $blocks = preg_split('/^## /m', $rest);
        $page = $meta + ['summary' => ''];
        $page['intro'] = trim(array_shift($blocks));
        $page['sections'] = [];
        $page['faqs'] = [];
        foreach ($blocks as $block) {
            [$heading, $body] = array_pad(explode("\n", $block, 2), 2, '');
            if (trim($heading) !== 'FAQ') {
                $page['sections'][] = [trim($heading), trim($body)];
                continue;
            }
            foreach (preg_split('/^### /m', trim($body)) as $item) {
                if (trim($item) !== '') {
                    [$question, $answer] = array_pad(explode("\n", $item, 2), 2, '');
                    $page['faqs'][] = [trim($question), trim($answer)];
                }
            }
        }

        return $page;
    }

    private static function split(string $source): array
    {
        $text = str_replace("\r\n", "\n", $source);
        $at = strpos($text, "\n---\n");
        if ($at === false) {
            throw new ApiError(400, 'Content file needs a header ending with ---');
        }
        $meta = [];
        foreach (array_filter(explode("\n", substr($text, 0, $at))) as $line) {
            [$key, $value] = array_pad(explode(':', $line, 2), 2, '');
            $meta[trim($key)] = trim($value);
        }

        return [$meta, substr($text, $at + 5)];
    }

    public static function savePage(string $key, array $page, ?int $serviceId = null): void
    {
        $db = Db::instance();
        $id = $db->insert('pages', [
            'page_key' => $key, 'service_id' => $serviceId, 'title' => $page['title'],
            'meta_title' => $page['metaTitle'], 'meta_description' => $page['metaDescription'], 'intro' => $page['intro'],
            'updated_at' => Vp::now(),
        ]);
        foreach ($page['sections'] as $i => [$heading, $body]) {
            $db->insert('page_sections', ['page_id' => $id, 'sort_order' => $i, 'heading' => $heading, 'body_md' => $body]);
        }
        foreach ($page['faqs'] as $i => [$question, $answer]) {
            $db->insert('page_faqs', ['page_id' => $id, 'sort_order' => $i, 'question' => $question, 'answer_md' => $answer]);
        }
    }

    private static function dropPages(string $column, int|string $value): void
    {
        $db = Db::instance();
        foreach ($db->all("SELECT id FROM pages WHERE {$column} = ?", $value) as $row) {
            $db->run('DELETE FROM page_sections WHERE page_id = ?', $row['id']);
            $db->run('DELETE FROM page_faqs WHERE page_id = ?', $row['id']);
            $db->run('DELETE FROM pages WHERE id = ?', $row['id']);
        }
    }

    /** Puts a photo in the media library, in the same sizes as an upload from the admin panel. */
    private static function cover(string $file, string $alt, string $caption = '', int $gallery = 0): int
    {
        $id = Vp::uuid();
        $copies = ["{$id}.webp" => [1600, 100_000, 78]];
        foreach (Files::IMAGE_WIDTHS as $width) {
            $copies["{$id}-{$width}.webp"] = [$width, 100_000, 72];
        }
        $saved = Files::saveImage($file, $copies, "The photo {$file} could not be read");

        return Db::instance()->insert('media', ['kind' => 'image', 'filename' => "{$id}.webp", 'alt' => $alt, 'caption' => $caption, 'gallery' => $gallery,
            'width' => $saved['width'], 'height' => $saved['height'], 'size_bytes' => $saved['size'], 'created_at' => Vp::now()]);
    }

    /**
     * Starter photos of the gallery page: content/gallery.json, from the prepared pictures in img/gallery.
     * Added once. After that the page is changed only in the admin panel, so a photo deleted there stays away.
     */
    private static function gallery(string $content): void
    {
        $db = Db::instance();
        $list = is_file("{$content}/gallery.json") ? json_decode(file_get_contents("{$content}/gallery.json"), true) : [];
        if (! $list || $db->get("SELECT 1 FROM settings WHERE `key` = 'gallery_added'")) {
            return;
        }
        $photos = [];
        foreach ($list as $slug => $caption) {
            foreach (['1280', '480'] as $width) {
                if (is_file($file = FCPATH . "img/gallery/{$slug}-{$width}.webp")) {
                    $photos[$file] = $caption;
                    break;
                }
            }
        }
        // Before the first build the pictures are not there yet; the next run adds them.
        if ($photos === []) {
            return;
        }
        $place = count($photos);
        foreach ($photos as $file => $caption) {
            self::cover($file, $caption, $caption, $place--);
        }
        $db->insert('settings', ['key' => 'gallery_added', 'value' => '1', 'updated_at' => Vp::now()]);
    }

    /** Re-running refreshes page text from the files but keeps each draft or published choice. */
    public static function run(): int
    {
        $db = Db::instance();
        $content = rtrim(Vp::path('contentDir'), '/\\');

        return $db->tx(static function () use ($db, $content): int {
            $pages = 0;
            foreach (glob("{$content}/pages/*.md") as $file) {
                $key = basename($file, '.md');
                self::dropPages('page_key', $key);
                self::savePage($key, self::parsePage(file_get_contents($file)));
                $pages++;
            }
            // City pages: content/cities/<city>.md. Which cities are shown is set in app/Config/Site.php ('locations').
            foreach (glob("{$content}/cities/*.md") as $file) {
                $key = 'city-' . basename($file, '.md');
                self::dropPages('page_key', $key);
                self::savePage($key, self::parsePage(file_get_contents($file)));
                $pages++;
            }
            // Starter blog posts are added once, so edits made in the admin panel are kept.
            // A photo beside the text, <slug>.webp, becomes the post's picture and goes into the media library.
            foreach (glob("{$content}/blogs/*.md") as $file) {
                $slug = basename($file, '.md');
                [$meta, $body] = self::split(file_get_contents($file));
                $photo = substr($file, 0, -3) . '.webp';
                $old = $db->get('SELECT id, featured_media_id, created_at, updated_at FROM blogs WHERE slug = ?', $slug);
                if ($old) {
                    // Only a post nobody has saved in the admin panel yet still gets its picture.
                    if (! $old['featured_media_id'] && $old['created_at'] === $old['updated_at'] && is_file($photo)) {
                        $db->run('UPDATE blogs SET featured_media_id = ? WHERE id = ?', self::cover($photo, $meta['imageAlt'] ?? $meta['title']), $old['id']);
                    }
                    continue;
                }
                $now = Vp::now();
                $db->insert('blogs', ['title' => $meta['title'], 'slug' => $slug, 'excerpt' => $meta['excerpt'],
                    'body_md' => trim($body), 'meta_title' => $meta['metaTitle'], 'meta_description' => $meta['metaDescription'],
                    'featured_media_id' => is_file($photo) ? self::cover($photo, $meta['imageAlt'] ?? $meta['title']) : null,
                    'status' => 'published', 'published_at' => $now, 'created_at' => $now, 'updated_at' => $now]);
            }
            self::gallery($content);
            // Services: content/services/<slug>.md, listed in the order of their "order:" header (then by file name).
            $services = [];
            foreach (glob("{$content}/services/*.md") as $file) {
                $page = self::parsePage(file_get_contents($file));
                $services[] = [(int) ($page['order'] ?? 999), basename($file, '.md'), $page];
            }
            sort($services);
            foreach ($services as $order => [, $slug, $page]) {
                $service = $db->get('SELECT id FROM services WHERE slug = ?', $slug);
                if ($service) {
                    $id = (int) $service['id'];
                    $db->run('UPDATE services SET name = ?, summary = ?, sort_order = ? WHERE id = ?', $page['title'], $page['summary'], $order, $id);
                } else {
                    $id = $db->insert('services', ['name' => $page['title'], 'slug' => $slug, 'summary' => $page['summary'],
                        'sort_order' => $order, 'updated_at' => Vp::now()]);
                }
                self::dropPages('service_id', $id);
                self::savePage("service:{$slug}", $page, serviceId: $id);
                $pages++;
            }

            return $pages;
        });
    }
}
