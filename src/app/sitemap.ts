import type { MetadataRoute } from "next";
import { SITE } from "@/lib/constants";
import { brandProductHref } from "@/lib/products";
import { sessionHref } from "@/components/education/Sessions";
import { getBrands, getCategoriesWithProducts, getSessions } from "@/lib/content";

/**
 * Built on every request. Prerendered, it froze at the last deploy: products renamed since then
 * were listed at dead addresses and their new ones not at all.
 */
export const dynamic = "force-dynamic";

/**
 * Every page worth indexing: published brands and products, stocked categories, upcoming sessions.
 *
 * A failed Firestore read is deliberately not caught. An error makes Google retry and keep the
 * sitemap it has; a short list served as a success tells it the missing pages are gone.
 *
 * No `lastModified`: nothing records when a page really changed, and Google ignores the field on
 * sites where it is wrong.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [brands, categories, sessions] = await Promise.all([
    getBrands(),
    getCategoriesWithProducts(),
    getSessions(),
  ]);

  return [
    { url: SITE.url, changeFrequency: "daily", priority: 1.0 },
    { url: `${SITE.url}/shop`, changeFrequency: "daily", priority: 0.9 },
    { url: `${SITE.url}/education-training`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE.url}/brands`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/about`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE.url}/contact`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE.url}/request-quote`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/faq`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE.url}/shipping-returns`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE.url}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE.url}/terms`, changeFrequency: "yearly", priority: 0.2 },
    ...categories.map((c) => ({
      url: `${SITE.url}/categories/${c.slug}`,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),
    ...brands.map((b) => ({
      url: `${SITE.url}/brands/${b.slug}`,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    ...brands.flatMap((b) =>
      b.products.map((p) => ({
        url: `${SITE.url}${brandProductHref(b.slug, p)}`,
        changeFrequency: "monthly" as const,
        priority: 0.6,
      })),
    ),
    ...sessions.map((s) => ({
      url: `${SITE.url}${sessionHref(s)}`,
      changeFrequency: "weekly" as const,
      priority: 0.5,
    })),
  ];
}
