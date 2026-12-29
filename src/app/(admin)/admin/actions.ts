"use server";

/**
 * All admin mutations.
 *
 * SECURITY: every action re-checks authentication and authorization itself. Server actions are
 * directly callable HTTP endpoints — the layout guard in (app)/layout.tsx does not protect them.
 * Never remove a `requireUser` / `requireAdmin` / `canEditBrand` call from an action because
 * "the UI already hides it".
 *
 * Persistence is Firestore (+ Firebase Auth for users, Firebase Storage for images) via the
 * helpers in `@/lib/content`, `@/lib/auth`, and `@/lib/firebase`.
 */

import crypto from "node:crypto";
import sharp from "sharp";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  addBanner,
  updateBanner,
  deleteBanner,
  reorderBanners,
  saveAboutContent,
  type AboutContent,
  addSession,
  updateSession,
  deleteSession,
  reorderSessions,
  type SessionInput,
  getCategories,
  createCategory,
  renameCategory,
  setCategoryImage,
  deleteCategory,
  reorderCategories,
  createSubcategory,
  renameSubcategory,
  deleteSubcategory,
  reorderSubcategories,
  brandExists,
  createBrand,
  saveBrand,
  deleteBrand,
  reorderBrands,
  getBrandForAdmin,
  getUserByEmail,
  upsertAdminUser,
  updateUserBrands,
  deleteAdminUserDoc,
  nextBrandOrder,
  type Banner,
  type Brand,
  type BrandProduct,
  type GalleryImage,
} from "@/lib/content";
import { bannerStyleFromForm } from "@/lib/banner-style";
import {
  authenticate,
  canEditBrand,
  createSession,
  destroySession,
  createFirebaseUser,
  deleteFirebaseUser,
  requireAdmin,
  requireUser,
} from "@/lib/auth";
import { getBucket } from "@/lib/firebase";
import {
  applyOrderPayment,
  getOrder,
  setOrderNote,
  setOrderStatus,
} from "@/lib/orders";
import { expireCheckoutSession, getCheckoutSession } from "@/lib/paymongo";
import { setInquiryStatus, setInquiryNote } from "@/lib/inquiries";
import { ORDER_STATUSES, ORDER_STATUS_LABELS, type OrderStatus } from "@/lib/order-status";
import {
  INQUIRY_STATUSES,
  INQUIRY_STATUS_LABELS,
  type InquiryStatus,
} from "@/lib/inquiry-status";
import { brandSlug, brandProductSlugify, previousSlugsFor } from "@/lib/products";
import { BRAND_GROUPS } from "@/lib/constants";
// NB: ActionState is NOT re-exported from here. A `export type { … }` in a "use server" module is
// picked up by the server-action transform as a runtime export and fails the build — consumers
// import the type straight from @/lib/form-data instead.
import { text, textList, type ActionState } from "@/lib/form-data";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Internal notes on an order or inquiry. Long enough for context, short enough to bound the doc. */
const MAX_NOTE = 2000;
/**
 * Refused even though sharp can decode it: SVG is markup, not a raster image — it can carry script,
 * and it's the riskiest thing to hand a decoder. Rasterising a logo to a fixed size would look bad
 * anyway, so there's nothing to gain by allowing it.
 */
const REJECTED_FORMATS = new Set(["svg"]);

/** Default resize bound: nothing outside a banner is ever shown wider than ~1000px. */
const MAX_IMAGE_BOX = { width: 1600, height: 1600 };
/**
 * Full-width banners (homepage/shop slides, brand hero) span the whole screen, so 1600px is enlarged
 * on wide and high-DPI displays. The box is 2.7:1 — the 1489×551 banner frame — so a correctly
 * shaped banner keeps up to ~3000px; `fit: "inside"` never crops or changes the ratio either way.
 */
const BANNER_IMAGE_BOX = { width: 3000, height: 1110 };

/**
 * Minimum shorter edge for an upload. Every surface that displays these renders them hundreds of
 * pixels wide, and `withoutEnlargement` means a tiny source stays tiny — a 46×46 file was once
 * accepted silently and then stretched across a 460px card.
 */
const MIN_IMAGE_EDGE = 200;

/** Refresh every surface that renders brand or banner content. */
function revalidateStorefront(slug?: string) {
  revalidatePath("/", "layout");
  revalidatePath("/brands");
  // "layout" so the brand page AND its nested product detail pages both refresh.
  if (slug) revalidatePath(`/brands/${slug}`, "layout");
  // Category pages list brand products, so refresh them all when brand content changes.
  revalidatePath("/categories/[slug]", "page");
}

/**
 * Upload an image to Firebase Storage and return a public download URL.
 * Returns "" when no file was supplied (an unchanged image field).
 *
 * Whatever goes in comes out as WebP: downscaled to fit `box` (1600px square by default; banners
 * pass BANNER_IMAGE_BOX) and re-encoded at quality 90, so files land at tens or hundreds of KB
 * instead of multi-MB. Uses Firebase's download-token URL rather than `makePublic()`: it works
 * with uniform bucket-level access and doesn't expose the whole bucket.
 *
 * Validation is decode-first rather than a MIME allowlist — whatever sharp can actually read is
 * accepted. An allowlist rejected valid files the browser had labelled with a blank or wrong type,
 * and told the user nothing useful when it did.
 */
async function storeUpload(
  file: FormDataEntryValue | null,
  prefix: string,
  box: { width: number; height: number } = MAX_IMAGE_BOX,
): Promise<string> {
  if (!(file instanceof File) || file.size === 0) return "";
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("Image must be 5 MB or smaller.");

  const image = sharp(Buffer.from(await file.arrayBuffer()));
  let meta;
  try {
    meta = await image.metadata();
  } catch {
    throw new Error(
      "That file isn't an image we can read. Try JPG, PNG, WebP, AVIF, TIFF or GIF.",
    );
  }

  if (meta.format && REJECTED_FORMATS.has(meta.format)) {
    throw new Error("SVG files aren't supported. Please upload a JPG, PNG or WebP instead.");
  }

  // Name the actual size: a guard that only says "too small" leaves the uploader guessing at why an
  // image they thought was fine came out blurry.
  const shortEdge = Math.min(meta.width ?? 0, meta.height ?? 0);
  if (shortEdge < MIN_IMAGE_EDGE) {
    throw new Error(
      `That image is only ${meta.width ?? 0}×${meta.height ?? 0}. ` +
        `Please upload one at least ${MIN_IMAGE_EDGE}px on its shorter side.`,
    );
  }

  // Resize (never upscale) and re-encode to WebP so Storage stays small. `rotate()` bakes in EXIF
  // orientation so phone photos aren't saved sideways.
  const compressed = await image
    .rotate()
    .resize({ ...box, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 90 })
    .toBuffer();

  const bucket = getBucket();
  const token = crypto.randomUUID();
  const name = `uploads/${prefix}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.webp`;
  await bucket.file(name).save(compressed, {
    resumable: false,
    metadata: {
      contentType: "image/webp",
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(
    name,
  )}?alt=media&token=${token}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Session
// ─────────────────────────────────────────────────────────────────────────────

export async function loginAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  let user;
  try {
    user = await authenticate(text(form, "email"), String(form.get("password") ?? ""));
  } catch {
    return { error: "Sign-in is temporarily unavailable. Please try again." };
  }
  if (!user) return { error: "Incorrect email or password." };
  await createSession(user);
  redirect("/admin");
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/admin/login");
}

// ─────────────────────────────────────────────────────────────────────────────
// Banner (admin only)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The hero's optional overlay copy. Pulled out because add and update take the identical set, and
 * the storefront treats a blank field as "don't render this part" — so an untouched form still
 * produces the old image-only banner.
 */
function bannerOverlay(form: FormData) {
  return {
    eyebrow: text(form, "eyebrow"),
    heading: text(form, "heading"),
    body: text(form, "body"),
    ctaLabel: text(form, "ctaLabel"),
    ctaHref: text(form, "ctaHref"),
    ctaAltLabel: text(form, "ctaAltLabel"),
    ctaAltHref: text(form, "ctaAltHref"),
    style: bannerStyleFromForm(form),
  };
}

export async function addBannerAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  try {
    const image = await storeUpload(form.get("image"), "banner", BANNER_IMAGE_BOX);
    if (!image) return { error: "Choose an image for the banner." };
    const mobileImage = await storeUpload(form.get("mobileImage"), "banner-mobile", BANNER_IMAGE_BOX);
    await addBanner({
      image,
      ...(mobileImage && { mobileImage }),
      alt: text(form, "alt"),
      href: text(form, "href"),
      ...bannerOverlay(form),
    });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not add the banner." };
  }

  revalidateStorefront();
  return { ok: "Banner added." };
}

export async function updateBannerAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const id = text(form, "id");

  try {
    const uploaded = await storeUpload(form.get("image"), "banner", BANNER_IMAGE_BOX);
    const patch: Partial<Omit<Banner, "id" | "order">> = {
      alt: text(form, "alt"),
      href: text(form, "href"),
      ...bannerOverlay(form),
    };
    if (uploaded) patch.image = uploaded;
    // A new phone image wins over the remove box; removing stores "", which reads back as "none",
    // so phones fall back to the main image.
    const mobileUploaded = await storeUpload(
      form.get("mobileImage"),
      "banner-mobile",
      BANNER_IMAGE_BOX,
    );
    if (mobileUploaded) patch.mobileImage = mobileUploaded;
    else if (form.get("removeMobileImage") === "1") patch.mobileImage = "";
    await updateBanner(id, patch);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save the banner." };
  }

  revalidateStorefront();
  return { ok: "Banner saved." };
}

export async function deleteBannerAction(form: FormData): Promise<void> {
  await requireAdmin();
  await deleteBanner(text(form, "id"));
  revalidateStorefront();
}

/**
 * Set the carousel order to the given id sequence. Plain-arg action so the client can call it
 * imperatively (drag-drop and the arrow buttons both submit the full desired order).
 */
export async function reorderBannersAction(ids: string[]): Promise<void> {
  await requireAdmin();
  await reorderBanners(ids);
  revalidateStorefront();
}

// ─────────────────────────────────────────────────────────────────────────────
// Training campaigns (admin only) — the seminars listed on /education-training
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Highlight rows, one bullet per line.
 *
 * A block pasted into a single textarea is split on its line breaks rather than stored as one
 * run-on bullet — HTML collapses newlines, so an unsplit paste renders as a single paragraph with
 * the author's markers stranded mid-line. Any leading ✔/•/- is dropped too, because the card draws
 * its own dot.
 */
function highlightList(form: FormData): string[] {
  return form
    .getAll("highlight")
    .filter((v): v is string => typeof v === "string")
    .flatMap((v) => v.split(/\r?\n/))
    .map((s) => s.replace(/^[\s✔✓•·\-–—*]+/, "").trim())
    .filter(Boolean);
}

/**
 * The same tidy-up as `highlightList`, for any repeated or newline-separated text field on the
 * session editor ("What's included", payment terms).
 */
function lineList(form: FormData, key: string): string[] {
  return form
    .getAll(key)
    .filter((v): v is string => typeof v === "string")
    .flatMap((v) => v.split(/\r?\n/))
    .map((s) => s.replace(/^[\s✔✓•·\-–—*]+/, "").trim())
    .filter(Boolean);
}

/**
 * Schedule rows from the two parallel inputs the editor renders per row.
 *
 * Paired by index, so a row keeps its time with its entry. Rows where the author filled in neither
 * are dropped; a row with only one of the two is kept, because "12:00 PM — Lunch" and a timeless
 * entry are both things a programme legitimately contains.
 */
function scheduleRows(form: FormData): { time: string; item: string }[] {
  const times = form.getAll("scheduleTime").map(String);
  const items = form.getAll("scheduleItem").map(String);
  const rows: { time: string; item: string }[] = [];
  for (let i = 0; i < Math.max(times.length, items.length); i++) {
    const time = (times[i] ?? "").trim();
    const item = (items[i] ?? "").trim();
    if (time || item) rows.push({ time, item });
  }
  return rows;
}

/** Optional whole-number field. Blank or unparseable reads as null, which clears the stored value. */
function optionalInt(form: FormData, key: string): number | null {
  const raw = text(form, key);
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Add or update one campaign — a single action for both, keyed on whether an `id` came through.
 * Every optional field is written on every save (as "" or null when blank) so clearing one in the
 * editor actually clears it; a merge write that skipped blank keys would keep the old value.
 */
export async function saveSessionAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const title = text(form, "title");
  if (!title) return { error: "Title is required." };
  const date = text(form, "date");
  // Without a date the campaign can't be placed on the calendar, sorted, or expired.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Pick a date for the campaign." };

  try {
    const uploaded = await storeUpload(form.get("image"), "sessions");
    const data: SessionInput = {
      title,
      summary: text(form, "summary"),
      highlights: highlightList(form),
      date,
      time: text(form, "time"),
      venue: text(form, "venue"),
      format: text(form, "format") === "online" ? "online" : "in-person",
      speaker: text(form, "speaker"),
      partnerBrand: text(form, "partnerBrand"),
      fee: text(form, "fee"),
      seatsLeft: optionalInt(form, "seatsLeft"),
      capacity: optionalInt(form, "capacity"),
      registerHref: text(form, "registerHref"),
      registerLabel: text(form, "registerLabel"),
      detailsLabel: text(form, "detailsLabel"),
      about: text(form, "about"),
      audience: text(form, "audience"),
      schedule: scheduleRows(form),
      included: lineList(form, "included"),
      certificateNote: text(form, "certificateNote"),
      feeNote: text(form, "feeNote"),
      dateNote: text(form, "dateNote"),
      formatNote: text(form, "formatNote"),
      payment: lineList(form, "payment"),
      detailsHref: text(form, "detailsHref"),
    };
    // A new upload wins; otherwise an explicit "remove" clears it, and a plain save keeps it.
    if (uploaded) data.image = uploaded;
    else if (form.get("removeImage") === "1") data.image = "";

    const id = text(form, "id");
    if (id) await updateSession(id, data);
    else await addSession(data);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save the campaign." };
  }

  revalidateStorefront();
  return { ok: "Campaign saved." };
}

export async function deleteSessionAction(form: FormData): Promise<void> {
  await requireAdmin();
  await deleteSession(text(form, "id"));
  revalidateStorefront();
}

/**
 * Set campaign order from a full id sequence. Plain-arg action so the client can call it
 * imperatively — drag-drop and the arrow buttons both submit the whole desired order.
 */
export async function reorderSessionsAction(ids: string[]): Promise<void> {
  await requireAdmin();
  await reorderSessions(ids);
  revalidateStorefront();
}

// ─────────────────────────────────────────────────────────────────────────────
// About section (admin only) — the "About" band on /about
// ─────────────────────────────────────────────────────────────────────────────

export async function saveAboutAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const heading = text(form, "heading");
  if (!heading) return { error: "Heading is required." };

  try {
    const uploaded = await storeUpload(form.get("image"), "about");
    const patch: Partial<AboutContent> = {
      eyebrow: text(form, "eyebrow"),
      heading,
      paragraphs: textList(form, "paragraph"),
      ctaLabel: text(form, "ctaLabel"),
      ctaHref: text(form, "ctaHref"),
    };
    // New upload wins; otherwise an explicit "use placeholder" clears it, and a plain save keeps it.
    if (uploaded) patch.image = uploaded;
    else if (form.get("removeImage") === "1") patch.image = "";
    await saveAboutContent(patch);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save the About section." };
  }

  revalidateStorefront();
  return { ok: "About section saved." };
}

// ─────────────────────────────────────────────────────────────────────────────
// Categories & subcategories (admin only)
// ─────────────────────────────────────────────────────────────────────────────

export async function createCategoryAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  try {
    await createCategory(text(form, "name"));
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not create the category." };
  }
  revalidateStorefront();
  return { ok: "Category created." };
}

export async function renameCategoryAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  try {
    await renameCategory(text(form, "slug"), text(form, "name"));
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not rename the category." };
  }
  revalidateStorefront();
  return { ok: "Category renamed." };
}

/**
 * Set or clear a category's tile photo for the home grid. "Remove" wins only when no new file was
 * chosen, so picking a replacement and ticking remove in the same save doesn't wipe the upload.
 */
export async function setCategoryImageAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const slug = text(form, "slug");

  let uploaded: string;
  try {
    uploaded = await storeUpload(form.get("image"), `category-${slug}`);
    if (!uploaded && !form.get("remove")) return { error: "Choose an image first." };
    await setCategoryImage(slug, uploaded);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save the category image." };
  }

  revalidateStorefront();
  return { ok: uploaded ? "Category image saved." : "Category image removed." };
}

export async function deleteCategoryAction(form: FormData): Promise<void> {
  await requireAdmin();
  await deleteCategory(text(form, "slug"));
  revalidateStorefront();
}

export async function reorderCategoriesAction(slugs: string[]): Promise<void> {
  await requireAdmin();
  await reorderCategories(slugs);
  revalidateStorefront();
}

export async function createSubcategoryAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  try {
    await createSubcategory(text(form, "category"), text(form, "name"));
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not create the subcategory." };
  }
  revalidateStorefront();
  return { ok: "Subcategory created." };
}

export async function renameSubcategoryAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  try {
    await renameSubcategory(text(form, "category"), text(form, "slug"), text(form, "name"));
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not rename the subcategory." };
  }
  revalidateStorefront();
  return { ok: "Subcategory renamed." };
}

export async function deleteSubcategoryAction(form: FormData): Promise<void> {
  await requireAdmin();
  await deleteSubcategory(text(form, "category"), text(form, "slug"));
  revalidateStorefront();
}

export async function reorderSubcategoriesAction(category: string, slugs: string[]): Promise<void> {
  await requireAdmin();
  await reorderSubcategories(category, slugs);
  revalidateStorefront();
}

// ─────────────────────────────────────────────────────────────────────────────
// Brands
// ─────────────────────────────────────────────────────────────────────────────

export async function createBrandAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const name = text(form, "name");
  if (!name) return { error: "Brand name is required." };

  const slug = brandSlug(name);
  if (!slug) return { error: "That name doesn't produce a usable URL." };
  if (await brandExists(slug)) {
    return { error: `A brand with the URL /brands/${slug} already exists.` };
  }

  try {
    const logo = await storeUpload(form.get("logo"), `logo-${slug}`);

    // New brands start as drafts so a half-finished page is never public.
    const brand: Brand = {
      slug,
      name,
      status: "draft",
      order: await nextBrandOrder(),
      featuredOnHome: true,
      group: "consumables",
      tagline: "",
      blurb: "",
      logo: logo || "/brand/logo.png",
      about: [],
      gallery: [],
      products: [],
      whyChoose: [],
      cta: {
        heading: "Interested in learning more?",
        body: "",
        buttonLabel: "Visit Official Website",
        websiteUrl: "",
      },
    };
    await createBrand(brand);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not create the brand." };
  }

  revalidateStorefront(slug);
  redirect(`/admin/brands/${slug}`);
}

export async function deleteBrandAction(form: FormData): Promise<void> {
  await requireAdmin();
  const slug = text(form, "slug");
  await deleteBrand(slug);
  revalidateStorefront(slug);
  redirect("/admin/brands");
}

/**
 * Set the storefront display order from a full slug sequence. Plain-arg action so the rail can call
 * it imperatively from drag-drop and the arrow buttons (admin only — marketing users see a subset).
 */
export async function reorderBrandsAction(slugs: string[]): Promise<void> {
  await requireAdmin();
  await reorderBrands(slugs);
  revalidateStorefront();
}

/**
 * Every brand-section save funnels through here so the ownership check exists in exactly one
 * place. `apply` receives the brand object and the submitted form.
 */
async function saveBrandSection(
  form: FormData,
  apply: (brand: Brand, form: FormData) => Promise<void> | void,
  successMessage: string,
): Promise<ActionState> {
  const user = await requireUser();
  const slug = text(form, "slug");

  if (!canEditBrand(user, slug)) {
    return { error: "You don't have access to this brand." };
  }

  const brand = await getBrandForAdmin(slug);
  if (!brand) return { error: "That brand no longer exists." };

  try {
    await apply(brand, form);
    await saveBrand(brand);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save changes." };
  }

  revalidateStorefront(slug);
  return { ok: successMessage };
}

export async function saveBrandStatusAction(_prev: ActionState, form: FormData) {
  return saveBrandSection(
    form,
    (brand) => {
      brand.status = form.get("status") === "published" ? "published" : "draft";
      brand.featuredOnHome = form.get("featuredOnHome") === "1";
    },
    "Status updated.",
  );
}

export async function saveBrandHeroAction(_prev: ActionState, form: FormData) {
  return saveBrandSection(
    form,
    async (brand) => {
      const uploaded = await storeUpload(form.get("heroImage"), `hero-${brand.slug}`, BANNER_IMAGE_BOX);
      if (uploaded) brand.heroImage = uploaded;
      if (form.get("remove") === "1") brand.heroImage = undefined;
    },
    "Hero banner saved.",
  );
}

export async function saveBrandLogoAction(_prev: ActionState, form: FormData) {
  return saveBrandSection(
    form,
    async (brand) => {
      const uploaded = await storeUpload(form.get("logo"), `logo-${brand.slug}`);
      if (!uploaded) throw new Error("Choose an image first.");
      brand.logo = uploaded;
    },
    "Logo saved.",
  );
}

export async function saveBrandAboutAction(_prev: ActionState, form: FormData) {
  return saveBrandSection(
    form,
    (brand) => {
      const name = text(form, "name");
      if (!name) throw new Error("Brand name can't be empty.");
      brand.name = name;
      brand.tagline = text(form, "tagline");
      brand.blurb = text(form, "blurb");
      brand.about = textList(form, "about");
      const group = text(form, "group");
      if (BRAND_GROUPS.some((g) => g.key === group)) {
        brand.group = group as (typeof BRAND_GROUPS)[number]["key"];
      }
    },
    "About section saved.",
  );
}

export async function saveBrandVideoAction(_prev: ActionState, form: FormData) {
  return saveBrandSection(
    form,
    (brand) => {
      brand.youtubeUrl = text(form, "youtubeUrl") || undefined;
    },
    "Video saved.",
  );
}

export async function saveBrandGalleryAction(_prev: ActionState, form: FormData) {
  return saveBrandSection(
    form,
    async (brand) => {
      // Existing rows come back as src+caption pairs; blank srcs mean the row was removed.
      const srcs = form.getAll("gallerySrc").map(String);
      const captions = form.getAll("galleryCaption").map(String);
      const kept: GalleryImage[] = [];
      srcs.forEach((src, i) => {
        if (!src) return;
        const caption = (captions[i] ?? "").trim();
        kept.push(caption ? { src, caption } : { src });
      });

      for (const file of form.getAll("newImages")) {
        const uploaded = await storeUpload(file, `gallery-${brand.slug}`);
        if (uploaded) kept.push({ src: uploaded });
      }

      brand.gallery = kept;
    },
    "Gallery saved.",
  );
}

/** Split a textarea value into trimmed, non-empty lines (one paragraph / bullet per line). */
function linesOf(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Parse a `productGalleryJson` hidden value into the kept (already-uploaded) gallery images. */
function parseGalleryJson(raw: string): GalleryImage[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((g) => g && typeof g.src === "string" && g.src)
      .map((g) => (g.caption ? { src: String(g.src), caption: String(g.caption) } : { src: String(g.src) }));
  } catch {
    return [];
  }
}

export async function saveBrandProductsAction(_prev: ActionState, form: FormData) {
  return saveBrandSection(
    form,
    async (brand) => {
      // Parallel per-row arrays (kept aligned by the client), plus per-row file inputs.
      const ids = form.getAll("productId").map(String);
      const names = form.getAll("productName").map(String);
      const prices = form.getAll("productPrice").map(String);
      const compareAts = form.getAll("productCompareAt").map(String);
      const summaries = form.getAll("productSummary").map(String);
      const categories = form.getAll("productCategory").map(String);
      const subcategories = form.getAll("productSubcategory").map(String);
      const allCategories = await getCategories();
      const descriptions = form.getAll("productDescription").map(String);
      const highlightsRaw = form.getAll("productHighlights").map(String);
      const galleryJson = form.getAll("productGalleryJson").map(String);
      const inStocks = form.getAll("productInStock").map(String);
      const contactSalesFlags = form.getAll("productContactSales").map(String);
      const existingImages = form.getAll("productImage").map(String);
      const files = form.getAll("productImageFile");

      // ---- TEMPORARY DIAGNOSTIC — remove once the tag-loss cause is confirmed. Read-only. ----
      // Untouched, collapsed rows have been losing their category on save; this shows whether the
      // client posted an empty select, posted nothing at all, or posted a value we then dropped.
      {
        const before = new Map(brand.products.map((p) => [p.id, p.category]));
        console.log("[products-save]", brand.slug, {
          names: names.length,
          ids: ids.length,
          categories: categories.length,
          subcategories: subcategories.length,
          prices: prices.length,
          inStocks: inStocks.length,
          images: existingImages.length,
          files: files.length,
        });
        names.forEach((n, i) => {
          const was = before.get(ids[i] ?? "");
          const posted = categories[i];
          const flag = was && !String(posted ?? "").trim() ? "  <-- LOSES TAG" : "";
          console.log(
            `  [${String(i).padStart(2)}] id=${(ids[i] ?? "").slice(0, 8)} cat=${JSON.stringify(posted)}` +
              ` sub=${JSON.stringify(subcategories[i])} was=${JSON.stringify(was)} ${String(n).slice(0, 32)}${flag}`,
          );
        });
      }
      // ---- END TEMPORARY DIAGNOSTIC ----

      const before = new Map(brand.products.map((p) => [p.id, p]));
      const usedSlugs = new Set<string>();
      const out: BrandProduct[] = [];
      for (let i = 0; i < names.length; i++) {
        const name = (names[i] ?? "").trim();
        if (!name) continue; // a blank name means the row was cleared/removed

        const id = ids[i] || crypto.randomUUID();

        // Slug always follows the current name (deduped within the brand); the read path recomputes
        // it too, so URLs never drift from a renamed product. The old slug is kept in
        // `previousSlugs` so links and search results for the old name redirect.
        let slug = brandProductSlugify(name, id);
        if (usedSlugs.has(slug)) {
          let n = 2;
          while (usedSlugs.has(`${slug}-${n}`)) n++;
          slug = `${slug}-${n}`;
        }
        usedSlugs.add(slug);

        // "Price on request" products hide the price on the storefront, so we don't retain a figure.
        const contactSales = contactSalesFlags[i] === "1";
        const price = contactSales ? 0 : Math.max(0, Math.round(Number(prices[i]) || 0));
        const compareAt = contactSales ? 0 : Math.round(Number(compareAts[i]) || 0);

        // A newly chosen file uploads (and compresses); otherwise keep the prior image URL.
        const uploaded = await storeUpload(files[i] ?? null, `product-${brand.slug}`);
        const image = uploaded || (existingImages[i] ?? "");

        // Gallery: kept images come back as JSON; new files (keyed by row id) upload and append.
        const gallery = parseGalleryJson(galleryJson[i] ?? "");
        for (const file of form.getAll(`productGalleryFiles_${id}`)) {
          const galleryUrl = await storeUpload(file, `bp-${brand.slug}`);
          if (galleryUrl) gallery.push({ src: galleryUrl });
        }

        const description = linesOf(descriptions[i] ?? "");
        const highlights = linesOf(highlightsRaw[i] ?? "");

        // Keep a category only if it exists, and a subcategory only if it belongs to that category.
        const rawCategory = (categories[i] ?? "").trim();
        const cat = allCategories.find((c) => c.slug === rawCategory);
        const category = cat?.slug;
        const rawSub = (subcategories[i] ?? "").trim();
        const subcategory =
          cat && cat.subcategories.some((s) => s.slug === rawSub) ? rawSub : undefined;

        out.push({
          id,
          slug,
          previousSlugs: previousSlugsFor(before.get(id), slug),
          name,
          price,
          compareAtPrice: compareAt > price ? compareAt : undefined,
          category,
          subcategory,
          summary: (summaries[i] ?? "").trim() || undefined,
          description: description.length ? description : undefined,
          highlights: highlights.length ? highlights : undefined,
          gallery: gallery.length ? gallery : undefined,
          image,
          inStock: inStocks[i] === "1",
          contactSales,
        });
      }
      brand.products = out;
    },
    "Products saved.",
  );
}

export async function saveBrandReasonsAction(_prev: ActionState, form: FormData) {
  return saveBrandSection(
    form,
    (brand) => {
      const titles = form.getAll("reasonTitle").map(String);
      const bodies = form.getAll("reasonBody").map(String);
      brand.whyChoose = titles
        .map((title, i) => ({ title: title.trim(), body: (bodies[i] ?? "").trim() }))
        .filter((r) => r.title);
    },
    "Reasons saved.",
  );
}

export async function saveBrandCtaAction(_prev: ActionState, form: FormData) {
  return saveBrandSection(
    form,
    (brand) => {
      const websiteUrl = text(form, "websiteUrl");
      if (websiteUrl && !/^https?:\/\//i.test(websiteUrl)) {
        throw new Error("The website URL must start with http:// or https://");
      }
      brand.cta = {
        heading: text(form, "heading") || "Interested in learning more?",
        body: text(form, "body"),
        buttonLabel: text(form, "buttonLabel") || "Visit Official Website",
        websiteUrl,
      };
    },
    "Contact section saved.",
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Users (admin only)
// ─────────────────────────────────────────────────────────────────────────────

export async function createUserAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const email = text(form, "email").toLowerCase();
  const name = text(form, "name");
  const password = String(form.get("password") ?? "");
  const brandSlugs = form.getAll("brandSlugs").map(String);

  if (!email || !name) return { error: "Name and email are required." };
  if (password.length < 8) return { error: "Password must be at least 8 characters." };
  if (await getUserByEmail(email)) {
    return { error: "That email already has an account." };
  }

  try {
    const uid = await createFirebaseUser(email, password, name);
    await upsertAdminUser({ uid, email, name, role: "marketing", brandSlugs });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not create the user." };
  }

  return { ok: `${name} can now sign in.` };
}

export async function updateUserBrandsAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();
  await updateUserBrands(text(form, "uid"), form.getAll("brandSlugs").map(String));
  return { ok: "Brand access updated." };
}

export async function deleteUserAction(form: FormData): Promise<void> {
  await requireAdmin();
  const uid = text(form, "uid");
  await deleteFirebaseUser(uid).catch(() => {});
  await deleteAdminUserDoc(uid);
  redirect("/admin/users");
}

// ─────────────────────────────────────────────────────────────────────────────
// Orders & inquiries
//
// These render nowhere on the storefront, so they deliberately do NOT call
// revalidateStorefront(). They revalidate their own admin paths instead — including the layout,
// since the sidebar's unread badges are computed there.
// ─────────────────────────────────────────────────────────────────────────────

function revalidateQueue(section: "orders" | "inquiries", id?: string) {
  // "layout" so the sidebar badge recounts, not just the list body.
  revalidatePath(`/admin/${section}`, "layout");
  if (id) revalidatePath(`/admin/${section}/${id}`);
}

export async function setOrderStatusAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const id = text(form, "id");
  const status = text(form, "status") as OrderStatus;
  if (!id) return { error: "That order no longer exists." };
  if (!ORDER_STATUSES.includes(status)) return { error: "Pick a valid status." };

  try {
    await setOrderStatus(id, status);

    // Cancelling an unpaid order kills its payment link too, so a customer can't pay it from a
    // stale tab. Best effort — this legitimately fails when the session is already expired or has
    // a payment in flight, and neither should block the cancellation.
    if (status === "cancelled") {
      const order = await getOrder(id);
      if (order?.paymentStatus === "awaiting_payment" && order.checkoutSessionId) {
        await expireCheckoutSession(order.checkoutSessionId).catch(() => false);
      }
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not update the order." };
  }

  revalidateQueue("orders", id);
  return { ok: `Marked as ${ORDER_STATUS_LABELS[status].toLowerCase()}.` };
}

/**
 * Ask PayMongo what actually happened to this order's payment.
 *
 * The escape hatch for when the webhook is down or was never registered. Zero risk — it only
 * reads the gateway's own truth and feeds it through the same transaction the webhook uses.
 */
export async function recheckPaymentAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const id = text(form, "id");
  if (!id) return { error: "That order no longer exists." };

  try {
    const order = await getOrder(id);
    if (!order) return { error: "That order no longer exists." };
    if (!order.checkoutSessionId) return { error: "This order has no PayMongo session to check." };

    const session = await getCheckoutSession(order.checkoutSessionId);
    if (!session) return { error: "PayMongo doesn't recognise that session." };

    if (session.paymentStatus === "paid") {
      const changed = await applyOrderPayment(id, {
        paymentStatus: "paid",
        paidAt: session.paidAt,
        paymentMethod: session.paymentMethod,
      });
      revalidateQueue("orders", id);
      return { ok: changed ? "Payment confirmed." : "Already marked paid." };
    }

    if (session.paymentStatus === "failed") {
      await applyOrderPayment(id, { paymentStatus: "failed" });
      revalidateQueue("orders", id);
      return { ok: "PayMongo reports the payment failed." };
    }

    return { ok: "PayMongo has no completed payment for this order yet." };
  } catch (err) {
    console.error("[admin] recheck payment failed:", err);
    return { error: "Could not reach PayMongo. Try again in a moment." };
  }
}

/**
 * Record a payment that happened off-platform — bank transfer, cash on pickup, or a gateway hiccup
 * settled by hand.
 *
 * This exists because the alternative is editing Firestore directly, which leaves no trace at all.
 * The guardrails matter more than the feature:
 *
 *   - `paymentMethod: "manual"` keeps gateway money and off-platform money distinguishable when
 *     anyone reconciles the books
 *   - an audit line naming the admin is appended to the order's note, so "who decided this?" has
 *     an answer a year from now
 *   - ONE WAY. There is no un-mark. A mistake gets another note, not rewritten history — and
 *     `applyOrderPayment` refuses to move anything off `paid` regardless.
 */
export async function markOrderPaidAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  // Never rely on the UI hiding the button — authorize the action itself.
  const user = await requireAdmin();

  const id = text(form, "id");
  if (!id) return { error: "That order no longer exists." };

  try {
    const order = await getOrder(id);
    if (!order) return { error: "That order no longer exists." };
    if (order.paymentStatus === "paid") return { ok: "Already marked paid." };

    const changed = await applyOrderPayment(id, {
      paymentStatus: "paid",
      paidAt: Date.now(),
      paymentMethod: "manual",
    });
    if (!changed) return { ok: "Already marked paid." };

    const stamp = new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" });
    const audit = `[${stamp}] Marked paid offline by ${user.email}`;
    await setOrderNote(id, `${order.note ? `${order.note}\n` : ""}${audit}`.slice(0, MAX_NOTE));
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not mark the order paid." };
  }

  revalidateQueue("orders", id);
  return { ok: "Marked as paid offline." };
}

export async function setOrderNoteAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const id = text(form, "id");
  if (!id) return { error: "That order no longer exists." };

  try {
    await setOrderNote(id, text(form, "note").slice(0, MAX_NOTE));
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save the note." };
  }

  revalidateQueue("orders", id);
  return { ok: "Note saved." };
}

export async function setInquiryStatusAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const id = text(form, "id");
  const status = text(form, "status") as InquiryStatus;
  if (!id) return { error: "That inquiry no longer exists." };
  if (!INQUIRY_STATUSES.includes(status)) return { error: "Pick a valid status." };

  try {
    await setInquiryStatus(id, status);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not update the inquiry." };
  }

  revalidateQueue("inquiries", id);
  return { ok: `Marked as ${INQUIRY_STATUS_LABELS[status].toLowerCase()}.` };
}

export async function setInquiryNoteAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const id = text(form, "id");
  if (!id) return { error: "That inquiry no longer exists." };

  try {
    await setInquiryNote(id, text(form, "note").slice(0, MAX_NOTE));
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save the note." };
  }

  revalidateQueue("inquiries", id);
  return { ok: "Note saved." };
}
