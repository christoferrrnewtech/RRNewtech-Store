/**
 * Page titles, meta descriptions and structured data, built from catalog data so they stay right as
 * products, brands and categories change in the admin.
 *
 * Pure functions, no reads: pages pass in what they already loaded.
 */

import { SITE, type BrandGroup } from "@/lib/constants";
import type { Brand, BrandProduct, StoreCategory } from "@/lib/content";
import { formatPHP } from "@/lib/format";
import { parseDescription, stripLinks } from "@/lib/product-description";
import { brandProductHref } from "@/lib/products";

/** Google cuts titles and descriptions to fit the screen, at roughly these lengths on desktop. */
const MAX_TITLE = 60;
const MAX_DESCRIPTION = 160;

const COUNTRY = "Philippines";
const SUFFIX = ` | ${SITE.shortName}`;

/** The site's own Organization node, so other pages can add to it instead of describing a second. */
export const ORGANIZATION_ID = `${SITE.url}/#organization`;

/** The first candidate that fits, best first. When none do, the last one. */
function firstFitting(candidates: string[], max: number): string {
  return candidates.find((c) => c.length <= max) ?? candidates[candidates.length - 1];
}

/** Shorten to `max`: at a sentence end if one falls in the second half, otherwise at a word. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const sentenceEnd = Math.max(...[". ", "! ", "? "].map((end) => head.lastIndexOf(end)));
  if (sentenceEnd > max / 2) return head.slice(0, sentenceEnd + 1);
  return `${head.slice(0, max - 1).replace(/\s+\S*$/, "").replace(/[\s,;:–—-]+$/, "")}…`;
}

/** `lead` followed by the fullest of `tails` that still fits, or on its own when it needs the room. */
function describe(leads: string[], tails: string[]): string {
  for (const tail of tails) {
    for (const lead of leads) {
      if (lead.length + 1 + tail.length <= MAX_DESCRIPTION) return `${lead} ${tail}`;
    }
  }
  return clip(leads[0], MAX_DESCRIPTION);
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

/** Text written for a page, cut down to a meta description. */
export function metaDescription(text: string): string {
  return clip(collapse(text), MAX_DESCRIPTION);
}

/** Closed with a full stop, so whatever follows doesn't run on from it. */
const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  return new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);
}

// ─────────────────────────────────────────────────────────────────────────────
// Products
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A product's name with its brand in front, unless it is already in there. Only the missing words
 * are added: "Optibond Universal" → "Kerr Optibond Universal", "Zoom Protective Eyewear" →
 * "Philips Zoom Protective Eyewear", "Laser SOL Tips 4 mm" unchanged.
 */
export function brandedName(productName: string, brandName: string): string {
  const name = collapse(productName);
  const inName = new Set(words(name));
  const has = (word: string) => words(word).every((w) => inName.has(w));
  const [first, ...rest] = brandName.split(/\s+/);
  return has(first) ? name : [first, ...rest.filter((w) => !has(w)), name].join(" ");
}

export function productTitle(productName: string, brandName: string): string {
  const full = brandedName(productName, brandName);
  // "(36 Pieces)" or "(PRE-ORDER ONLY)" goes first when the name runs long; the page shows it all.
  const short = full.replace(/\s*\([^()]*\)$/, "");
  return firstFitting(
    [`${full} ${COUNTRY}${SUFFIX}`, `${full} ${COUNTRY}`, full, `${short} ${COUNTRY}`, short],
    MAX_TITLE,
  );
}

/** What the product costs and how to get it: the full version, then a shorter one if there is one. */
function buyingLine(product: BrandProduct): string[] {
  if (product.contactSales) {
    return [
      `Request a quote for delivery anywhere in the ${COUNTRY}.`,
      `Request a quote in the ${COUNTRY}.`,
    ];
  }
  if (!product.inStock) {
    return [`Ask us about availability in the ${COUNTRY}.`];
  }
  const price = formatPHP(product.price);
  return [`${price} with nationwide delivery in the ${COUNTRY}.`, `${price}, delivered nationwide.`];
}

/**
 * The product's own summary plus how to buy it. Many products deliberately have no summary; theirs
 * is built from the name rather than the long description, which often opens with a slogan.
 */
export function productDescription(product: BrandProduct, brandName: string): string {
  const summary = collapse(product.summary ?? "");
  const name = brandedName(product.name, brandName);
  return describe(
    summary ? [sentence(summary)] : [`${name} from ${SITE.name}.`, `${name}.`],
    buyingLine(product),
  );
}

/** Long enough to be a sentence about the product rather than a slogan above one. */
const PROSE_LENGTH = 100;

/** The product's summary, or the first real paragraph of its description. */
function productCopy(product: BrandProduct): string | undefined {
  if (product.summary?.trim()) return collapse(product.summary);
  const paragraphs = parseDescription(product.description, product.name).flatMap((block) =>
    block.type === "paragraph" ? [collapse(stripLinks(block.text))] : [],
  );
  return paragraphs.find((p) => p.length >= PROSE_LENGTH) ?? paragraphs[0];
}

/**
 * schema.org Product, for price and stock in search results — or null for a product priced on
 * request. Google rejects a Product with no offer, rating or review, and would report every one of
 * those pages as an error.
 *
 * Shipping isn't repeated here: the store-wide policy is on /shipping-returns.
 */
export function productSchema(product: BrandProduct, brand: Pick<Brand, "slug" | "name" | "logo">) {
  if (product.contactSales) return null;
  const url = `${SITE.url}${brandProductHref(brand.slug, product)}`;
  const images = [product.image || brand.logo, ...(product.gallery ?? []).map((g) => g.src)];
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: collapse(product.name),
    description: productCopy(product),
    // The id the cart, GA and the Meta Pixel already report for this product.
    sku: product.id,
    // Uploads are absolute URLs; seeded logos are paths.
    image: images.filter(Boolean).map((src) => new URL(src, SITE.url).href),
    brand: { "@type": "Brand", name: brand.name },
    offers: {
      "@type": "Offer",
      url,
      priceCurrency: "PHP",
      price: product.price,
      availability: product.inStock
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Brands
// ─────────────────────────────────────────────────────────────────────────────

const GROUP_PHRASE: Record<BrandGroup, string> = {
  equipment: "Dental Equipment",
  consumables: "Dental Supplies",
  "laser-whitening": "Laser & Whitening",
};

export function brandTitle(brand: Pick<Brand, "name" | "group">): string {
  const lead = `${brand.name} ${COUNTRY}`;
  // Brands saved before groups existed have none; the brand cards treat those as consumables too.
  const full = `${lead} – ${GROUP_PHRASE[brand.group] ?? GROUP_PHRASE.consumables}`;
  return firstFitting([`${full}${SUFFIX}`, full, lead], MAX_TITLE);
}

export function brandDescription(brand: Pick<Brand, "name" | "blurb" | "products">): string {
  const blurb = collapse(brand.blurb);
  const count = brand.products.length;
  const tails = brand.products.some((p) => !p.contactSales)
    ? [`Shop ${count} products with nationwide delivery in the ${COUNTRY}.`, `Delivered across the ${COUNTRY}.`]
    : [`Request a quote from ${SITE.name} in the ${COUNTRY}.`, `Request a quote in the ${COUNTRY}.`];
  return describe([blurb ? sentence(blurb) : `${brand.name} dental products from ${SITE.name}.`], tails);
}

/** For the /brands index. */
export function brandsDescription(brandNames: string[]): string {
  const lead = `Dental brands we distribute in the ${COUNTRY}`;
  return clip(brandNames.length ? `${lead}: ${listNames(brandNames)}.` : `${lead}.`, MAX_DESCRIPTION);
}

// ─────────────────────────────────────────────────────────────────────────────
// Categories
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A category name as someone shopping for it would say it. Category names assume you already know
 * you're in a dental store, but a search result doesn't: "Curing Lights" → "Dental Curing Lights",
 * and "Laser Dentistry" → "Laser Dentistry Supplies", which patients looking for a clinic can tell
 * apart from a treatment.
 */
function categoryPhrase(name: string): string {
  if (/(dentistry|odontics)$/i.test(name)) return `${name} Supplies`;
  return /\b(dental|oral)\b/i.test(name) ? name : `Dental ${name}`;
}

export function categoryTitle(categoryName: string): string {
  // "Equipment – Chairs, Compressor, HV Suction": keep the search phrase together, details after.
  const [head, ...details] = collapse(categoryName).split(/\s+[–—-]\s+/);
  const lead = `${categoryPhrase(head)} ${COUNTRY}`;
  const full = details.length ? `${lead}: ${details.join(", ")}` : lead;
  return firstFitting([`${full}${SUFFIX}`, full, `${lead}${SUFFIX}`, lead], MAX_TITLE);
}

export function categoryDescription(
  category: Pick<StoreCategory, "name" | "blurb">,
  count: number,
  brandNames: string[],
): string {
  const lead = sentence(collapse(category.blurb ?? "") || categoryPhrase(category.name));
  if (count === 0) return lead;
  const products = `${count} product${count === 1 ? "" : "s"}`;
  const delivery = `with nationwide delivery in the ${COUNTRY}.`;
  return describe(
    [lead],
    [`${products} from ${listNames(brandNames)}, ${delivery}`, `${products} ${delivery}`],
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Breadcrumbs
// ─────────────────────────────────────────────────────────────────────────────

/** schema.org BreadcrumbList from the home page down to this one, which goes last. */
export function breadcrumbSchema(trail: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ name: "Home", path: "" }, ...trail].map((step, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: step.name,
      item: `${SITE.url}${step.path}`,
    })),
  };
}
