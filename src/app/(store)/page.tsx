import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CategoryCircles } from "@/components/shop/CategoryCircles";
import { BrandShowcase } from "@/components/home/BrandShowcase";
import { StoreHero } from "@/components/home/StoreHero";
import { TrustStrip } from "@/components/home/TrustStrip";
import { CategoryGrid } from "@/components/home/CategoryGrid";
import { PromoShelf } from "@/components/home/PromoShelf";
import { ClinicCta } from "@/components/home/ClinicCta";
import { SECTIONS } from "@/lib/constants";

export const metadata: Metadata = {
  description:
    "Buy dental supplies and equipment online in the Philippines: imaging, lasers, 3D printing, " +
    "infection control and oral care, with nationwide delivery.",
  alternates: { canonical: "/" },
};

/** Storefront landing page. The filterable catalog lives at /shop. */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{
    category?: string;
    sort?: string;
    q?: string;
    brand?: string;
    min?: string;
    max?: string;
  }>;
}) {
  const { category, sort, q, brand, min, max } = await searchParams;

  // The filterable catalog moved to /shop. Anything already linking a filter or search at the root —
  // a bookmark, an indexed URL, a link the old CatalogFilters or SearchBar pushed — is forwarded
  // there rather than landing on a marketing page that silently ignores it.
  if (q?.trim() || category || brand || min || max || sort) {
    const forwarded = new URLSearchParams(
      Object.entries({ q: q?.trim(), category, brand, min, max, sort }).filter(
        ([, v]) => v,
      ) as [string, string][],
    );
    redirect(`/shop?${forwarded}`);
  }

  return (
    <>
      <h1 className="sr-only">Dental supplies and equipment in the Philippines</h1>

      <StoreHero />

      {SECTIONS.trustStrip && <TrustStrip />}

      {SECTIONS.categoryGrid && <CategoryGrid />}

      {SECTIONS.promoShelf && <PromoShelf />}

      {SECTIONS.categoryCircles && <CategoryCircles activeCategory="all" />}

      {SECTIONS.brandWall && <BrandShowcase />}

      {SECTIONS.clinicCta && <ClinicCta />}
    </>
  );
}
