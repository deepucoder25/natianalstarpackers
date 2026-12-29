import data from '../generated/assets.json';
export interface Variant { src: string; width: number; height: number }
export interface Photo { slug: string; caption: string; variants: Variant[] }
export const assets = data as {
  logo: Variant[] | null;
  /** Shown when a page is shared on social media. */
  share: Variant | null;
  services: Record<string, Variant[]>;
  gallery: Photo[];
  videos: { caption: string; src: string }[];
};

/** A gallery photo by its file name, without the extension. */
export const photo = (slug: string): Photo | undefined => assets.gallery.find((p) => p.slug === slug);

// Which gallery photo stands for which service. A file assets/img/services/<service>.jpg takes its place.
const SERVICE_PHOTOS: Record<string, string> = {
  'home-shifting': 'long-sofa-wrapped-with-film-and-rope',
  'office-relocation': 'wrapped-bed-panels-and-cabinets-ready-to-shift',
  'packing-and-unpacking': 'packed-household-boxes-stacked-at-home',
  'loading-and-unloading': 'movers-loading-wrapped-sofa-into-truck',
  'intercity-shifting': 'stacked-sofas-packed-for-transport',
  'storage-and-warehousing': 'two-packed-sofas-on-foam-sheet',
};
export function servicePhoto(slug: string, name: string): Photo | undefined {
  const own = assets.services[slug];
  return own ? { slug, caption: name, variants: own } : photo(SERVICE_PHOTOS[slug] ?? '');
}
