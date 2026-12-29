import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pin the workspace root to this project (a stray lockfile exists in the home dir).
  turbopack: { root: __dirname },
  // Admin image uploads go through Server Actions, which cap the request body at 1 MB by default.
  // Raw uploads are validated up to 5 MB (then compressed to WebP server-side), so lift the limit.
  experimental: {
    serverActions: { bodySizeLimit: "6mb" },
  },
  // `src/lib/locations.ts` reads data/ph-locations.json with a path built at RUNTIME, which Next's
  // file tracing cannot see — so without this the file is left out of the deployed bundle and the
  // checkout address dropdowns come up empty in production while working perfectly in dev.
  // Scoped to "/**" rather than just "/checkout": `(store)/actions.ts` is imported by the inquiry
  // forms too, so the Server Action that reads this file can be resolved against a route other than
  // the one that rendered it. Costs nothing — the standalone output holds one copy however many
  // routes declare it — and the failure it prevents is empty address dropdowns in production while
  // everything works locally.
  outputFileTracingIncludes: {
    "/**": ["./data/ph-locations.json"],
  },
  images: {
    // Must be spelled out, although it is Next's own default: Firebase App Hosting turns image
    // resizing off unless the config sets this. Without it every photo went out at full size and
    // straight from Firebase Storage, which bypasses the CDN and has browsers re-check it on every
    // visit; and banners with a phone version showed that version on desktops too. Needs the memory
    // set in apphosting.yaml.
    unoptimized: false,
    // Next's list without its near-duplicates (750, 1080, 2048). Every width is another address in
    // the HTML of every photo, and another copy to resize and cache.
    deviceSizes: [640, 828, 1200, 1920, 3840],
    // Uploads get a new URL each time (see `storeUpload`), so a resized copy never goes stale. A
    // long life means the CDN answers and the server rarely has to resize the same photo again.
    minimumCacheTTL: 60 * 60 * 24 * 31,
    // The server's own copies. App Hosting runs on Cloud Run, whose disk is memory, so they have to
    // stay small.
    maximumDiskCacheSize: 50_000_000,
    remotePatterns: [
      // Only for orders placed while the placeholder catalog existed: their saved line images point
      // here, and the admin order page still renders them.
      { protocol: "https", hostname: "picsum.photos" },
      { protocol: "https", hostname: "fastly.picsum.photos" },
      // Admin-uploaded images (banners, brand logos/heroes, gallery) served from Firebase Storage.
      // Only our bucket: the hostname alone would let anyone resize any Firebase project's images
      // through this server.
      {
        protocol: "https",
        hostname: "firebasestorage.googleapis.com",
        pathname: "/v0/b/rnr-dental-clinics.firebasestorage.app/o/**",
      },
    ],
    // 75 (Next's default) for product listing cards and small thumbnails; 85 for banners, brand
    // imagery, category tiles and product detail pages, where 75 visibly softens the image.
    // Next 16 rejects any `quality` prop not listed here.
    qualities: [75, 85],
  },
};

export default nextConfig;
