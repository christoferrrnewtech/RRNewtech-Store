/**
 * Category taxonomy + pure product-URL helpers.
 *
 * CLIENT-SAFE: this module has no server-only imports, so client components may import from here.
 *
 * Products themselves are brand-owned and live in Firestore under each brand — read them with
 * `getBrands()` / `getBrandBySlug()` from `@/lib/content`.
 *
 * The category taxonomy (`CATEGORIES` / `CategorySlug`) stays in code: `CategorySlug` is a
 * compile-time union relied on across the app for type safety. Categories are also mirrored into
 * Firestore by the seed script for the admin / landing page to read.
 */

import type { BrandProduct } from "@/lib/content";

export type CategorySlug =
  | "anesthetics"
  | "occlusion-tmj"
  | "burs-diamonds"
  | "cosmetic-restorative"
  | "curing-lights"
  | "handpieces"
  | "photography"
  | "digital-dentistry"
  | "imaging-xray"
  | "disposables-ppe"
  | "endodontics"
  | "equipment"
  | "finishing-polishing"
  | "hand-instruments"
  | "infection-control"
  | "laboratory"
  | "laser-dentistry"
  | "loupes-magnification"
  | "oral-hygiene"
  | "preventive"
  | "orthodontics"
  | "pediatric"
  | "periodontics"
  | "prosthodontics"
  | "surgical-implant"
  | "uniforms-scrubs";

export type Category = {
  slug: CategorySlug;
  name: string;
  blurb: string;
  /** Optional icon path (under /public) for the category circle. Falls back to initials. */
  icon?: string;
};

// The store's real dental taxonomy. Order defines how the category circles are displayed.
export const CATEGORIES: Category[] = [
  { slug: "anesthetics", name: "Anesthetics", blurb: "Local anesthetics, needles & topical gels." },
  { slug: "occlusion-tmj", name: "Bite Analysis / Occlusion / TMJ", blurb: "Articulating papers, bite registration & TMJ aids." },
  { slug: "burs-diamonds", name: "Burs & Diamonds", blurb: "Diamond & carbide burs for cutting and finishing." },
  { slug: "cosmetic-restorative", name: "Cosmetic & Restorative Dentistry", blurb: "Composites, bonding agents, cements & liners." },
  { slug: "curing-lights", name: "Curing Lights", blurb: "LED curing lights, guides & radiometers." },
  { slug: "handpieces", name: "Dental Handpieces", blurb: "High- & low-speed handpieces and attachments." },
  { slug: "photography", name: "Dental Photography", blurb: "Cameras, contrastors & intraoral mirrors." },
  { slug: "digital-dentistry", name: "Digital Dentistry", blurb: "Intraoral scanners, CAD/CAM & milling supplies." },
  { slug: "imaging-xray", name: "Digital Imaging & X-Ray", blurb: "Sensors, phosphor plates & X-ray accessories." },
  { slug: "disposables-ppe", name: "Disposables / PPE", blurb: "Gloves, masks, gowns, ejectors & barriers." },
  { slug: "endodontics", name: "Endodontics", blurb: "Files, sealers, obturation & irrigation." },
  { slug: "equipment", name: "Equipment – Chairs, Compressor, HV Suction", blurb: "Dental chairs, compressors & suction systems." },
  { slug: "finishing-polishing", name: "Finishing & Polishing", blurb: "Discs, strips, cups & polishing pastes." },
  { slug: "hand-instruments", name: "Hand Instruments", blurb: "Mirrors, explorers, scalers & forceps." },
  { slug: "infection-control", name: "Infection Control & Disinfection", blurb: "Sterilization, disinfectants & surface care." },
  { slug: "laboratory", name: "Laboratory Materials", blurb: "Impression materials, gypsum, waxes & acrylics." },
  { slug: "laser-dentistry", name: "Laser Dentistry", blurb: "Soft- & hard-tissue lasers and tips." },
  { slug: "loupes-magnification", name: "Loupes & Magnification", blurb: "Loupes, headlights & magnification." },
  { slug: "oral-hygiene", name: "Oral Hygiene Products", blurb: "Brushes, floss, rinses & interdental care." },
  { slug: "preventive", name: "Oral Prophylaxis & Preventive Dentistry", blurb: "Prophy paste, sealants & fluoride." },
  { slug: "orthodontics", name: "Orthodontics", blurb: "Brackets, wires, elastics & ortho accessories." },
  { slug: "pediatric", name: "Pediatric Dentistry", blurb: "Kid-friendly restoratives, crowns & tools." },
  { slug: "periodontics", name: "Periodontics", blurb: "Scalers, curettes & ultrasonic scaling." },
  { slug: "prosthodontics", name: "Prosthodontics", blurb: "Crown & bridge, denture & impression supplies." },
  { slug: "surgical-implant", name: "Surgical & Implant Dentistry", blurb: "Implants, surgical kits & sutures." },
  { slug: "uniforms-scrubs", name: "Uniforms & Scrubs Suits", blurb: "Scrubs, gowns & clinic apparel." },
];

// ─────────────────────────────────────────────────────────────────────────────
// Pure, client-safe helpers. Product *reads* live in @/lib/content (server-only, Firestore).
// ─────────────────────────────────────────────────────────────────────────────

/** URL-safe slug for a brand display name (e.g. "Shining Digital" → "shining-digital"). */
export function brandSlug(brand: string): string {
  return brand
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/** Slug for a brand-owned product, from its name; falls back to its id when the name is empty. */
export function brandProductSlugify(name: string, fallbackId: string): string {
  return brandSlug(name) || fallbackId;
}

/**
 * The slugs a product should answer to besides its current one, given how it was stored before this
 * save. Returns undefined when there are none, so the field stays out of Firestore.
 */
export function previousSlugsFor(
  before: { slug?: string; previousSlugs?: string[] } | undefined,
  currentSlug: string,
): string[] | undefined {
  const slugs = new Set(before?.previousSlugs);
  if (before?.slug) slugs.add(before.slug);
  slugs.delete(currentSlug);
  return slugs.size ? [...slugs] : undefined;
}

/**
 * Products renamed before `previousSlugs` existed: "brand/old-slug" → current slug. Renames since
 * then are recorded on the product itself, so this list should not need to grow.
 */
const EARLIER_RENAMES: Record<string, string> = {
  "curaprox/curaprox-be-you-gentle-teeth-whitening-toothpaste-six-different-flavor-with-fluoride-60ml-1-pack-2":
    "curaprox-be-you-gentle-teeth-whitening-toothpaste-six-different-flavor-with-fluoride-60ml-1-pack",
  "durr-dental/durr-tornado-compressors": "tornado-compressors",
  "kerr/comporoller-spatula-shaped-tips-5308": "comporoller-spatula-shaped-tips-no-5308",
  "lasotronix/lasontronix-smart-m-st1": "lasotronix-smart-m-st1",
  "rundeer/rundeer-scanner": "rundeer-v5-pro-intraoral-scanner",
  "rundeer/rundeer-sensor-1-5": "rundeer-sensor-1-5m",
  "rundeer/rundeer-gun-x-ray-gun": "rundeer-handheld-x-ray-gun",
  "sprintray/spintray-capsule-shade-a1": "sprintray-capsule-shade-a1",
  "sprintray/spintray-capsule-shade-a2": "sprintray-capsule-shade-a2",
};

/**
 * The product that used to live at `oldSlug`, for redirecting. Call it only once no current product
 * matches: a freed-up name can be taken by another product, and the one using it now must win.
 */
export function findRenamedProduct<P extends { slug?: string; previousSlugs?: string[] }>(
  brandSlugValue: string,
  products: P[],
  oldSlug: string,
): P | undefined {
  const slug = EARLIER_RENAMES[`${brandSlugValue}/${oldSlug}`] ?? oldSlug;
  return products.find((p) => p.slug === slug || p.previousSlugs?.includes(slug));
}

/**
 * The parts of a product its card draws, plus the tags grids filter on. Use it for anything handed
 * to a client component: all of that is written into the page's HTML, and a whole product carries
 * its description, specs and gallery along.
 */
export function cardProduct(product: BrandProduct): BrandProduct {
  const { id, slug, name, price, compareAtPrice, category, subcategory } = product;
  const { summary, image, inStock, contactSales } = product;
  return {
    id,
    slug,
    name,
    price,
    compareAtPrice,
    category,
    subcategory,
    summary,
    image,
    inStock,
    contactSales,
  };
}

/** Canonical detail-page URL for a brand product. Single source of truth for the URL shape. */
export function brandProductHref(
  brandSlugValue: string,
  product: { slug?: string; id: string },
): string {
  return `/brands/${brandSlugValue}/${product.slug ?? product.id}`;
}

/**
 * "Contact a sales agent" URL for a product priced on request.
 *
 * Carries which product is being asked about, so the inquiry that lands in /admin/inquiries names
 * it instead of arriving as an anonymous "how much is this?". The contact page re-resolves both
 * slugs against Firestore, so a mangled link degrades to the plain form rather than breaking.
 */
export function contactSalesHref(
  brandSlugValue: string,
  product: { slug?: string; id: string },
): string {
  const params = new URLSearchParams({
    product: product.slug ?? product.id,
    brand: brandSlugValue,
  });
  return `/contact?${params}`;
}
