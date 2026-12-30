// Company details are edited in app/Config/Site.php. The build copies them into generated/site.json.
import comp from '../generated/site.json';
export interface Address {
  street: string;
  locality: string;
  region: string;
  postalCode: string;
  country: string;
}

export interface Link { label: string; href: string }

export interface SiteConfig {
  name: string;
  /** One line about the business. */
  tagline: string;
  /** Small text above the home page heading. */
  eyebrow: string;
  /** schema.org type for search engines, such as LocalBusiness. */
  schemaType: string;
  phone: string;
  phoneIntl: string;
  /** A second number, shown beside the first. */
  phone2?: string;
  email?: string;
  whatsapp?: string;
  /** The message a WhatsApp chat starts with. */
  whatsappText: string;
  address: Address;
  addressText: string;
  established?: number;
  happyClients?: string;
  /** For search engines (LocalBusiness priceRange). '' leaves it out. */
  priceRange: string;
  googleRating?: number;
  googleReviewCount?: string;
  homeCity: string;
  homeKeyword: string;
  locale: string;
  nav: Link[];
  footerLinks: Link[];
  /** Offices, shown in the footer, on /contact-us/ and on /branches/. */
  branches: { city: string; address: string; phone?: string }[];
  /** Shown on /video-gallery/. `id` is the part after "v=" in a YouTube address. */
  youtubeVideos: { id: string; title: string }[];
  social: { name: string; url: string }[];
  /** Page keys (content/pages) served by the generic page route. */
  contentPages: string[];
}

export const site: SiteConfig = {
  name: comp.name,
  tagline: comp.tagline,
  eyebrow: comp.eyebrow,
  schemaType: comp.schemaType || 'LocalBusiness',
  phone: comp.phone,
  phoneIntl: comp.phoneIntl,
  phone2: comp.phone2 || undefined,
  email: comp.mail,
  whatsapp: comp.whatsapp,
  whatsappText: comp.whatsappText,
  address: {
    street: comp.address1,
    locality: comp.city,
    region: comp.state,
    postalCode: comp.postalCode,
    country: comp.country,
  },
  addressText: comp.address,
  established: Number(comp.startYear) || undefined,
  priceRange: comp.priceRange,
  happyClients: comp.happyClients,
  googleRating: Number(comp.googleRating) || undefined,
  googleReviewCount: comp.googleReviewCount,
  homeCity: comp.city,
  homeKeyword: comp.homeKeyword,
  locale: comp.locale,
  nav: comp.nav,
  footerLinks: comp.footerLinks,
  branches: comp.branches as SiteConfig['branches'],
  youtubeVideos: comp.youtubeVideos,
  social: comp.social,
  contentPages: comp.contentPages,
};

/** States and cities with their own page ('locations' in app/Config/Site.php). */
export interface City { name: string; slug: string; state: string; stateSlug: string; href: string; office?: SiteConfig['branches'][number] }
export interface State { name: string; slug: string; href: string; cities: City[]; office?: City }
const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
export const states: State[] = Object.entries(comp.locations as Record<string, string[]>).map(([name, list]) => {
  const slug = slugOf(name);
  const cities = list.map((city): City => ({ name: city, slug: slugOf(city), state: name, stateSlug: slug, href: `/city/${slugOf(city)}/`,
    office: site.branches.find((b) => b.city.split(',')[0]!.trim() === city) }));
  return { name, slug, href: `/branches/${slug}/`, cities, office: cities.find((c) => c.office) };
});

/** The city whose page this is, or '' on other pages. The quote forms start with it as "Moving from". */
export const cityAt = (path: string) => states.flatMap((s) => s.cities).find((c) => c.href === path)?.name ?? '';

/** An office on Google Maps. */
export const mapLink = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/** A wa.me link that opens a chat with the business, starting with the given (or the default) message. */
export const whatsappLink = (text = site.whatsappText) =>
  `https://wa.me/${site.whatsapp}?text=${encodeURIComponent(text)}`;
