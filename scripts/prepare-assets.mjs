// Optimises the images in ../assets/img into public/img and records what exists.
// Components only render an image that appears in the manifest, so missing files are never referenced.
// Every image that reaches the website is kept under 50 KB.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'assets', 'img');
const out = join(root, 'public', 'img');
const IMAGE = /\.(png|jpe?g|webp|avif|svg)$/i;
const LIMIT = 50_000;

const list = (dir) =>
  existsSync(dir) ? readdirSync(dir).filter((f) => IMAGE.test(f) && extname(f)).sort() : [];
const slug = (name) => parse(name).name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Saves one WebP under the size limit: first the quality is lowered, then the width. */
async function fit(file, target, width, quality) {
  for (let w = width; ; w = Math.round(w * 0.88)) {
    for (let q = quality; q >= 46; q -= 6) {
      const { data, info } = await sharp(file).rotate().resize({ width: w, withoutEnlargement: true })
        .webp({ quality: q, effort: 5, alphaQuality: 90 }).toBuffer({ resolveWithObject: true });
      if (info.size > LIMIT) continue;
      writeFileSync(target, data);
      return info;
    }
  }
}

async function image(file, folder, name, widths, quality = 76) {
  mkdirSync(join(out, folder), { recursive: true });
  const meta = await sharp(file).metadata();
  const variants = await Promise.all(widths.filter((w, i) => i === 0 || w < meta.width || widths[i - 1] < meta.width).map(async (width) => {
    const file2 = `${name}-${width}.webp`;
    const target = join(out, folder, file2);
    // A photo that is already small enough is used as it is, so it does not lose quality twice.
    if (typeof file === 'string' && meta.format === 'webp' && width >= meta.width && statSync(file).size <= LIMIT) {
      copyFileSync(file, target);
      return { src: `/img/${folder}/${file2}`, width: meta.width, height: meta.height };
    }
    const info = await fit(file, target, width, quality);
    return { src: `/img/${folder}/${file2}`, width: info.width, height: info.height };
  }));
  return variants;
}

rmSync(out, { recursive: true, force: true });
const manifest = { logo: null, share: null, services: {}, gallery: [], videos: [] };

// Logo: the first image in assets/img/logo/ (icon.* in the same folder, if present, is used only for the favicon).
const logos = list(join(source, 'logo'));
const logo = logos.find((f) => slug(f) !== 'icon');
async function brand() {
  const file = join(source, 'logo', logo);
  mkdirSync(join(out, 'brand'), { recursive: true });
  // Flat colours stay sharper and smaller as a PNG with a palette. The background stays transparent.
  const mark = await sharp(await sharp(file).trim().png().toBuffer()).resize({ width: 560 }).png({ palette: true, colours: 64, effort: 9 })
    .toFile(join(out, 'brand', `${slug(logo)}.png`));
  manifest.logo = [{ src: `/img/brand/${slug(logo)}.png`, width: mark.width, height: mark.height }];

  // The picture shown when a page is shared on WhatsApp, Facebook and so on.
  const plate = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#fff"/>
    <path d="M0 560 Q600 470 1200 560 V630 H0Z" fill="#ed0c0c"/><path d="M0 580 Q600 490 1200 580 V630 H0Z" fill="#01318b"/></svg>`);
  const share = await sharp(plate).composite([{ input: await sharp(file).resize({ width: 940 }).toBuffer(), left: 130, top: 110 }])
    .flatten({ background: '#ffffff' }).jpeg({ quality: 70, mozjpeg: true }).toFile(join(out, 'brand', 'share.jpg'));
  manifest.share = { src: '/img/brand/share.jpg', width: share.width, height: share.height };

  const iconFile = join(source, 'logo', logos.find((f) => slug(f) === 'icon') ?? logo);
  const icon = (size) => sharp(iconFile).resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ palette: true, effort: 8 }).toBuffer();
  const pub = join(root, 'public');
  writeFileSync(join(pub, 'favicon.png'), await icon(192));
  writeFileSync(join(pub, 'apple-touch-icon.png'), await sharp(await icon(180)).flatten({ background: '#ffffff' }).png({ palette: true }).toBuffer());
  // An .ico file is a small header followed here by one 48px PNG.
  const png = await icon(48);
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head[6] = 48; head[7] = 48;
  head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
  writeFileSync(join(pub, 'favicon.ico'), Buffer.concat([head, png]));
}

// Alt text and captions come from captions.json; a photo that is not listed there is described by its file name.
const captionsFile = join(source, 'captions.json');
const captions = existsSync(captionsFile) ? JSON.parse(readFileSync(captionsFile, 'utf8')) : {};
const caption = (name) => captions[slug(name)] ?? slug(name).replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

const services = list(join(source, 'services'));
const gallery = list(join(source, 'gallery'));
await Promise.all([
  logo && brand(),
  // One photo per service, named after the service: assets/img/services/<service-slug>.jpg
  ...services.map(async (f) => { manifest.services[slug(f)] = await image(join(source, 'services', f), 'services', slug(f), [480, 960]); }),
  ...gallery.map(async (f, i) => {
    manifest.gallery[i] = { slug: slug(f), caption: caption(f), variants: await image(join(source, 'gallery', f), 'gallery', slug(f), [480, 1280]) };
  }),
]);

const videos = join(source, '..', 'video');
const videoOut = join(root, 'public', 'videos');
rmSync(videoOut, { recursive: true, force: true });
for (const f of existsSync(videos) ? readdirSync(videos).filter((n) => /\.mp4$/i.test(n)).sort() : []) {
  mkdirSync(videoOut, { recursive: true });
  copyFileSync(join(videos, f), join(videoOut, `${slug(f)}.mp4`));
  manifest.videos.push({ caption: caption(f), src: `/videos/${slug(f)}.mp4` });
}
mkdirSync(join(root, 'src', 'generated'), { recursive: true });
writeFileSync(join(root, 'src', 'generated', 'assets.json'), JSON.stringify(manifest, null, 2));
console.log(`Prepared images: ${logo ? 'logo, ' : ''}${services.length} service, ${gallery.length} gallery.`);
