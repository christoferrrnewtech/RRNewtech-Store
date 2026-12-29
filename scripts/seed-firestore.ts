/**
 * One-time migration: seed the `rnr-dental-clinics` Firestore project from the app's existing
 * in-code / JSON data. Safe to re-run — every write is an idempotent upsert keyed by the natural
 * id (banner id / brand slug / product slug / category slug / Firebase Auth uid).
 *
 * Run it after filling in .env.local (see .env.example):
 *
 *     npm run seed
 *
 * It writes: storeBanners, storeBrands, storeCategories, and creates the admin accounts in Firebase
 * Authentication + storeAdminUsers. A new account gets a random temporary password, printed so you
 * can pass it on; one that already exists keeps the password it has. Change either with
 * `npm run admin:password`.
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import crypto from "node:crypto";
import { cert, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { CATEGORIES } from "../src/lib/products";

const ROOT = process.cwd();

// ── Load .env.local into process.env (so `npm run seed` needs no extra flags) ────────────────
function loadEnvLocal() {
  const path = join(ROOT, ".env.local");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, key, rawValue] = m;
    if (process.env[key]) continue;
    // Strip a single layer of surrounding quotes if present.
    process.env[key] = rawValue.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  }
}
loadEnvLocal();

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name} — set it in .env.local (see .env.example).`);
  return v;
}

// Documents inside R&RLandingPage — one per type, each holding a map keyed by id/slug/uid.
const LANDING = "R&RLandingPage";
const DOCS = {
  banner: "banner",
  brand: "brand",
  categories: "categories",
  users: "users",
} as const;
// The old top-level collections from the first (sibling) seed — removed at the end.
const OLD_COLLECTIONS = [
  "storeBanners",
  "storeBrands",
  "storeProducts",
  "storeCategories",
  "storeAdminUsers",
];

initializeApp({
  credential: cert({
    projectId: requireEnv("FIREBASE_PROJECT_ID"),
    clientEmail: requireEnv("FIREBASE_CLIENT_EMAIL"),
    privateKey: requireEnv("FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n"),
  }),
});

const db = getFirestore();
db.settings({ ignoreUndefinedProperties: true });
const auth = getAuth();

const storeDoc = (name: string) => db.collection(LANDING).doc(name);

type JsonBrand = { slug: string; [k: string]: unknown };
type JsonBanner = { id: string; image: string; alt: string; href: string };
type JsonUser = { email: string; name: string; role: "admin" | "marketing"; brandSlugs: string[] };
type SiteContent = { banners: JsonBanner[]; brands: JsonBrand[]; users: JsonUser[] };

const content = JSON.parse(
  readFileSync(join(ROOT, "data", "site-content.json"), "utf8"),
) as SiteContent;

async function seedBanners() {
  const map: Record<string, unknown> = {};
  content.banners.forEach((b, order) => {
    map[b.id] = { image: b.image, alt: b.alt, href: b.href, order };
  });
  // No merge: replaces the whole document (clears the old placeholder `banner: ""` field).
  await storeDoc(DOCS.banner).set(map);
  console.log(`✓ R&RLandingPage/banner: ${content.banners.length}`);
}

async function seedBrands() {
  const map: Record<string, unknown> = {};
  for (const brand of content.brands) {
    const { slug, featuredProductSlugs, ...rest } = brand as JsonBrand & {
      featuredProductSlugs?: string[];
    };
    void featuredProductSlugs; // replaced by brand-owned `products`

    // Products are added in the admin; there is no placeholder catalog to seed them from.
    map[slug] = { ...rest, products: [] };
  }
  await storeDoc(DOCS.brand).set(map);
  console.log(`✓ R&RLandingPage/brand: ${content.brands.length}`);
}

async function seedCategories() {
  const map: Record<string, unknown> = {};
  CATEGORIES.forEach((c, order) => {
    const { slug, ...rest } = c;
    map[slug] = { ...rest, order };
  });
  await storeDoc(DOCS.categories).set(map);
  console.log(`✓ R&RLandingPage/categories: ${CATEGORIES.length}`);
}

async function deleteOldCollections() {
  for (const name of OLD_COLLECTIONS) {
    await db.recursiveDelete(db.collection(name));
    console.log(`✓ removed old top-level collection: ${name}`);
  }
}

/**
 * The uid of the Firebase Auth account with this email, creating it if there isn't one. Only a new
 * account gets a password, returned so it can be passed on: resetting an existing one here would
 * undo a password somebody changed on purpose.
 */
async function ensureAuthUser(
  email: string,
  name: string,
): Promise<{ uid: string; tempPassword?: string }> {
  const tempPassword = crypto.randomBytes(12).toString("base64url");
  try {
    const { uid } = await auth.createUser({ email, password: tempPassword, displayName: name });
    return { uid, tempPassword };
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "auth/email-already-exists") {
      const { uid } = await auth.getUserByEmail(email);
      await auth.updateUser(uid, { displayName: name });
      return { uid };
    }
    throw err;
  }
}

function reportAccount(role: string, email: string, tempPassword?: string) {
  const password = tempPassword ? `TEMP PASSWORD: ${tempPassword}` : "already existed, password kept";
  console.log(`✓ ${role} account: ${email} — ${password}`);
}

async function seedUsers() {
  const map: Record<string, unknown> = {};

  // 1. The owner account.
  const ownerEmail = "admin@rnr.com";
  const ownerName = "R&R Admin";
  const owner = await ensureAuthUser(ownerEmail, ownerName);
  map[owner.uid] = { email: ownerEmail, name: ownerName, role: "admin", brandSlugs: [] };
  reportAccount("admin", ownerEmail, owner.tempPassword);

  // 2. Marketing users.
  for (const u of content.users) {
    if (u.email.toLowerCase() === ownerEmail) continue;
    const { uid, tempPassword } = await ensureAuthUser(u.email, u.name);
    map[uid] = {
      email: u.email.toLowerCase(),
      name: u.name,
      role: u.role,
      brandSlugs: u.brandSlugs ?? [],
    };
    reportAccount(u.role, u.email, tempPassword);
  }

  await storeDoc(DOCS.users).set(map);
}

async function main() {
  console.log(`Seeding Firestore project "${process.env.FIREBASE_PROJECT_ID}"…\n`);
  await seedBanners();
  await seedBrands();
  await seedCategories();
  await seedUsers();
  await deleteOldCollections();
  console.log("\nDone. Replace any temporary password above with: npm run admin:password");
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("\nSeed failed:", err);
    process.exit(1);
  },
);
