# Site images

Add files here, then run `npm run build`. A missing image is simply not shown.

| Path | Used for |
| --- | --- |
| `logo/` (first image) | Header and footer logo, with a transparent background. `logo/icon.png` is the favicon. |
| `gallery/` | Photos of the sections (home, city and service pages). The gallery page itself is changed in the admin panel under Gallery; `content/gallery.json` lists the photos it starts with. The file name is the web address, so describe the photo in it. |
| `captions.json` | Alt text and caption of each gallery photo, by file name without the extension. Without an entry, the file name is used. |
| `services/<service-slug>.jpg` | Optional: a photo for one service, for example `services/car-transport.jpg`. Otherwise `src/lib/assets.ts` says which gallery photo a service shows. |

Videos (`.mp4`) go in `assets/video/` and appear on the video gallery page.

Use lowercase, hyphenated names. The build converts photos to WebP and keeps every file under 50 KB.
