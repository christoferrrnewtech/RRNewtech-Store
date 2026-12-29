/**
 * Cart line model + builders — CLIENT-SAFE.
 *
 * This module has no server-only imports, so both the Server Components that *produce* cart lines
 * (product cards, product pages) and the client cart store in `cart.tsx` can import from it.
 * The cart store itself is `"use client"`, so it can't hand these helpers back to a server
 * component — hence the split, same reasoning as `brands/[slug]/sections.ts`.
 *
 * Every product is a `BrandProduct` (keyed by id, nested under a brand). A cart line stores its own
 * `href` so the cart renders links without re-fetching the brand.
 */

import { brandProductHref } from "@/lib/products";
import type { BrandProduct } from "@/lib/content";

/** Highest quantity allowed on a single line. Keeps a stuck "+" from reaching absurd totals. */
export const MAX_QUANTITY = 99;

/**
 * Which catalog a line came from. "catalog" is retired: it was the placeholder `/products/*` seed
 * catalog, now removed. The value survives only so orders placed back then still read correctly —
 * nothing creates one any more, and `isCartItem` drops any still sitting in a saved cart.
 */
export type CartItemSource = "catalog" | "brand";

export type CartItem = {
  /** Collision-proof line key, `${source}:${id}` — the dedupe key for the whole cart. */
  key: string;
  /** Always "brand" for a live cart line — see CartItemSource. */
  source: CartItemSource;
  /** `BrandProduct.id`. */
  id: string;
  /** Canonical detail-page URL, stored so the cart links out without re-fetching. */
  href: string;
  name: string;
  /** Unit price in PHP (whole pesos) at the time it was added — see the price-drift note below. */
  price: number;
  /** Unit label ("box", "pc"); "" for brand products, which have none — render it conditionally. */
  unit: string;
  /** SKU for analytics attribution; falls back to the natural id when the source has no SKU. */
  sku: string;
  category: string;
  image: string;
  quantity: number;
};

/** A cart line before it enters the cart — the store supplies the quantity. */
export type NewCartItem = Omit<CartItem, "quantity">;

/** Clamp any incoming quantity to a whole number within [1, MAX_QUANTITY]. */
export function clampQuantity(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_QUANTITY, Math.max(1, Math.floor(n)));
}

/**
 * Cart line for a brand-owned product (`/brands/[slug]/[productSlug]`).
 *
 * Keyed on `product.id`, not its slug: `toBrand()` in `content.ts` re-derives the slug from the
 * product name on every read, so renaming a product in admin would silently change a slug-based
 * key and orphan the line. The slug lives in `href` instead, via the shared URL helper.
 */
export function brandCartItem(
  product: BrandProduct,
  brandSlugValue: string,
  brandName: string,
  image: string,
): NewCartItem {
  return {
    key: `brand:${product.id}`,
    source: "brand",
    id: product.id,
    href: brandProductHref(brandSlugValue, product),
    name: product.name,
    price: product.price,
    unit: "",
    // BrandProduct has no SKU field — the id is the stable identifier analytics can attribute on.
    sku: product.id,
    category: brandName,
    image,
  };
}

/**
 * Runtime guard for a persisted cart line.
 *
 * Cart data survives in localStorage indefinitely, so it outlives any given deploy: a line written
 * by an older build, hand-edited, or truncated must not reach render. A single item with a
 * non-numeric `price` would otherwise turn the subtotal into NaN and break the entire cart UI.
 */
export function isCartItem(value: unknown): value is CartItem {
  if (typeof value !== "object" || value === null) return false;
  const i = value as Record<string, unknown>;

  return (
    isNonEmptyString(i.key) &&
    // "catalog" lines point at the removed placeholder products: unbuyable, and their links 404.
    i.source === "brand" &&
    isNonEmptyString(i.id) &&
    isNonEmptyString(i.href) &&
    (i.href as string).startsWith("/") &&
    isNonEmptyString(i.name) &&
    typeof i.price === "number" &&
    Number.isFinite(i.price) &&
    i.price >= 0 &&
    typeof i.unit === "string" &&
    typeof i.sku === "string" &&
    typeof i.category === "string" &&
    isNonEmptyString(i.image) &&
    typeof i.quantity === "number" &&
    Number.isInteger(i.quantity) &&
    i.quantity >= 1 &&
    i.quantity <= MAX_QUANTITY
  );
}

function isNonEmptyString(v: unknown): boolean {
  return typeof v === "string" && v.length > 0;
}
