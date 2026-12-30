<?php

namespace Modules\Gallery\Controllers;

use App\Controllers\Api;
use App\Libraries\ApiError;
use App\Libraries\Files;
use App\Libraries\Input;
use App\Libraries\Vp;

class Gallery extends Api
{
    private const VIDEO_LINK = '#^https://(www\.youtube\.com/watch\?v=[\w-]{6,20}|youtu\.be/[\w-]{6,20}|vimeo\.com/\d{5,15})$#';
    private const TYPES = ['webp' => 'image/webp', 'mp4' => 'video/mp4', 'webm' => 'video/webm'];

    /** The photos of the gallery page, in the order they are shown. */
    public const PUBLIC_LIST = "SELECT filename, alt, caption, width, height FROM media WHERE kind = 'image' AND gallery > 0 ORDER BY gallery DESC, id DESC";

    protected array $actionRoles = ['index' => ['editor'], 'upload' => ['editor'], 'link' => ['editor'], 'edit' => ['editor'], 'move' => ['editor'], 'remove' => ['editor']];

    /** Normally the web server sends uploads itself; this covers setups where it cannot. */
    public function file(string $name = '')
    {
        $path = Files::uploadDir() . '/' . $name;
        if (! preg_match(Files::SAFE_NAME, $name) || ! is_file($path)) {
            throw ApiError::notFound('File not found');
        }

        return $this->response
            ->setHeader('Content-Type', self::TYPES[pathinfo($name, PATHINFO_EXTENSION)])
            ->setHeader('Cache-Control', 'public, max-age=31536000, immutable')
            ->setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
            ->setBody(file_get_contents($path));
    }

    public function index()
    {
        return array_map(fn ($m) => $m + ['usedBy' => $this->usage($m)], $this->db()->all('SELECT * FROM media ORDER BY id DESC'));
    }

    private function meta(Input $in): array
    {
        return [$in->text('alt', 0, 200, false), $in->text('caption', 0, 300, false)];
    }

    private function row(int $id): array
    {
        return $this->db()->get('SELECT * FROM media WHERE id = ?', $id) ?? throw ApiError::notFound('Media not found');
    }

    public function upload()
    {
        $in = $this->input();
        [$alt, $caption] = $this->meta($in);
        $gallery = $in->choice('gallery', ['0', '1'], false) === '1';
        $in->done();

        $maxImage = (int) Vp::config('maxImageMb') * 1048576;
        $maxVideo = (int) Vp::config('maxVideoMb') * 1048576;
        $file = Files::received($this->request->getFile('file'), max($maxImage, $maxVideo), 'The file is too large for this server')
            ?? throw new ApiError(400, 'Choose a file to upload');
        $type = Files::sniff($file->getTempName())
            ?? throw new ApiError(400, 'Only JPEG, PNG, WebP, MP4 and WebM files are accepted');

        if ($gallery && $type !== 'image') {
            throw new ApiError(400, 'The photo gallery takes only JPEG, PNG and WebP pictures');
        }

        $id = Vp::uuid();
        $width = $height = null;
        $size = $file->getSize();
        if ($type === 'image') {
            if ($size > $maxImage) {
                throw new ApiError(400, 'Image is too large');
            }
            if (! $alt) {
                throw new ApiError(400, 'Describe the image in the alt text field');
            }
            $filename = "{$id}.webp";
            $copies = [$filename => [1600, 100_000, 78]];
            foreach (Files::IMAGE_WIDTHS as $w) {
                $copies["{$id}-{$w}.webp"] = [$w, 100_000, 72];
            }
            ['width' => $width, 'height' => $height, 'size' => $size] = Files::saveImage($file->getTempName(), $copies, 'That image could not be read');
        } else {
            if ($size > $maxVideo) {
                throw new ApiError(400, 'Video is too large');
            }
            $filename = "{$id}.{$type}";
            $file->move(Files::uploadDir(), $filename);
        }
        $mediaId = $this->db()->insert('media', [
            'kind' => $type === 'image' ? 'image' : 'video', 'filename' => $filename, 'alt' => $alt ?? '', 'caption' => $caption ?? '',
            'width' => $width, 'height' => $height, 'size_bytes' => $size, 'created_by' => $this->admin['id'], 'created_at' => Vp::now(),
            'gallery' => $gallery ? $this->nextPlace() : 0,
        ]);
        $this->db()->audit($this->admin['id'], 'uploaded', 'media', $mediaId, ['filename' => $filename]);

        return $this->row($mediaId);
    }

    public function link()
    {
        $in = $this->input();
        $url = $in->text('url', 1, 200);
        [$alt, $caption] = $this->meta($in);
        $in->done();
        if (! preg_match(self::VIDEO_LINK, $url)) {
            throw new ApiError(400, 'Use a YouTube or Vimeo video link starting with https://');
        }
        $id = $this->db()->insert('media', ['kind' => 'video_link', 'url' => $url, 'alt' => $alt ?? '', 'caption' => $caption ?? '',
            'created_by' => $this->admin['id'], 'created_at' => Vp::now()]);
        $this->db()->audit($this->admin['id'], 'link_added', 'media', $id);

        return $this->row($id);
    }

    public function edit(string $id)
    {
        $in = $this->input();
        [$alt, $caption] = $this->meta($in);
        $gallery = $in->choice('gallery', ['0', '1'], false);
        $in->done();
        $media = $this->row((int) $id);
        if ($gallery === '1' && $media['kind'] !== 'image') {
            throw new ApiError(400, 'Only photos can be shown in the photo gallery');
        }
        if ($gallery !== null && ($gallery === '1') !== ($media['gallery'] > 0)) {
            $this->db()->run('UPDATE media SET gallery = ? WHERE id = ?', $gallery === '1' ? $this->nextPlace() : 0, (int) $id);
        }
        $this->db()->run('UPDATE media SET alt = IFNULL(?, alt), caption = IFNULL(?, caption) WHERE id = ?', $alt, $caption, (int) $id);

        return $this->row((int) $id);
    }

    /** A new photo goes to the front of the gallery page. */
    private function nextPlace(): int
    {
        return 1 + (int) $this->db()->get('SELECT MAX(gallery) AS n FROM media')['n'];
    }

    /** Changes places with the photo before or after it on the gallery page. */
    public function move(string $id)
    {
        $in = $this->input();
        $to = $in->choice('to', ['earlier', 'later']);
        $in->done();
        $media = $this->row((int) $id);
        $db = $this->db();
        $other = $media['gallery'] < 1 ? null : $db->get($to === 'earlier'
            ? 'SELECT id, gallery FROM media WHERE gallery > ? ORDER BY gallery LIMIT 1'
            : 'SELECT id, gallery FROM media WHERE gallery > 0 AND gallery < ? ORDER BY gallery DESC LIMIT 1', $media['gallery']);
        if ($other) {
            $db->tx(static function () use ($db, $media, $other): void {
                $db->run('UPDATE media SET gallery = ? WHERE id = ?', $other['gallery'], $media['id']);
                $db->run('UPDATE media SET gallery = ? WHERE id = ?', $media['gallery'], $other['id']);
            });
        }

        return $this->row((int) $id);
    }

    public function remove(string $id)
    {
        $media = $this->row((int) $id);
        $usedBy = $this->usage($media);
        if ($usedBy && ($this->query()['force'] ?? '') !== 'true') {
            throw new ApiError(409, 'Used on published content: ' . implode(', ', $usedBy), ['usedBy' => $usedBy]);
        }
        $this->db()->run('DELETE FROM media WHERE id = ?', (int) $id);
        $this->db()->audit($this->admin['id'], 'deleted', 'media', (int) $id, ['filename' => $media['filename'], 'forced' => (bool) $usedBy]);
        if ($media['filename']) {
            Files::delete($media['filename']);
        }

        return null;
    }

    private function usage(array $media): array
    {
        $like = '%' . ($media['filename'] ? explode('.', $media['filename'])[0] : $media['url']) . '%';

        return array_column([
            ...($media['gallery'] > 0 ? [['title' => 'Photo gallery']] : []),
            ...$this->db()->all("SELECT title FROM blogs WHERE status = 'published' AND (featured_media_id = ? OR body_md LIKE ?)", $media['id'], $like),
            ...$this->db()->all("SELECT DISTINCT p.title FROM pages p JOIN page_sections s ON s.page_id = p.id
                WHERE p.status = 'published' AND s.body_md LIKE ?", $like),
        ], 'title');
    }
}
