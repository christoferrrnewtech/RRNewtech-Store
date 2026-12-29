import type { Metadata } from "next";
import { JsonLd } from "@/components/analytics/JsonLd";
import { Container } from "@/components/ui/Container";
import { SITE, FREE_SHIPPING_THRESHOLD } from "@/lib/constants";
import { formatPHP } from "@/lib/format";
import { ORGANIZATION_ID } from "@/lib/seo";
import { FLAT_SHIPPING_FEE, SHIPPING_LINE_DESCRIPTION } from "@/lib/shipping";

export const metadata: Metadata = {
  title: "Shipping & Returns",
  description:
    "Shipping options, delivery times, and the returns policy for orders from R&R Newtech Dental Corporation across the Philippines.",
  alternates: { canonical: "/shipping-returns" },
};

const php = (amount: { value: number } | { minValue: number } | { maxValue: number }) => ({
  "@type": "MonetaryAmount",
  currency: "PHP",
  ...amount,
});

const deliveryRate = (orderValue: object, fee: number) => ({
  "@type": "ShippingConditions",
  shippingDestination: { "@type": "DefinedRegion", addressCountry: SITE.address.countryCode },
  orderValue,
  shippingRate: php({ value: fee }),
});

/**
 * What checkout charges for delivery (see lib/shipping.ts), so Google can show it beside products.
 *
 * Delivery times and the returns policy are left out on purpose: the page still says its terms are
 * placeholders, and this would publish them to search results as fact. Add `transitTime` and
 * `hasMerchantReturnPolicy` here once they are confirmed.
 */
const shippingSchema = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": ORGANIZATION_ID,
  name: SITE.legalName,
  url: SITE.url,
  hasShippingService: {
    "@type": "ShippingService",
    name: SHIPPING_LINE_DESCRIPTION,
    fulfillmentType: "https://schema.org/FulfillmentTypeDelivery",
    shippingConditions: [
      // Prices are whole pesos, so the last paid order is one peso under the threshold.
      deliveryRate(php({ maxValue: FREE_SHIPPING_THRESHOLD - 1 }), FLAT_SHIPPING_FEE),
      deliveryRate(php({ minValue: FREE_SHIPPING_THRESHOLD }), 0),
    ],
  },
};

export default function ShippingReturnsPage() {
  return (
    <Container className="max-w-3xl py-12">
      <JsonLd data={shippingSchema} />
      <h1 className="font-[family-name:var(--font-display)] text-3xl font-bold text-fg">
        Shipping &amp; Returns
      </h1>
      <p className="mt-2 text-sm text-muted-light">
        Policy details below are placeholders — confirm final terms before launch.
      </p>

      <div className="mt-8 space-y-8 text-base leading-relaxed text-muted">
        <section>
          <h2 className="text-lg font-bold text-fg">Nationwide shipping</h2>
          <p className="mt-2">
            We deliver to clinics and homes across the Philippines, with tracking on every order.
            Delivery typically takes 2–5 business days for Metro Manila and 3–7 business days for
            provincial addresses, depending on the location.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-bold text-fg">Shipping fees</h2>
          <p className="mt-2">
            Delivery is a flat {formatPHP(FLAT_SHIPPING_FEE)} nationwide, shown on your order
            summary before you pay. Orders over {formatPHP(FREE_SHIPPING_THRESHOLD)} ship free. Bulk
            or oversized equipment orders may be quoted separately — our team will confirm before
            dispatch.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-bold text-fg">Returns &amp; replacements</h2>
          <p className="mt-2">
            Damaged, defective, or incorrect items may be returned or replaced within 7 days of
            delivery. For hygiene and safety reasons, opened consumables and sterile products cannot
            be returned unless they arrived damaged or defective.
          </p>
          <p className="mt-2">
            To start a return, email {SITE.email} with your order details and photos of the item.
          </p>
        </section>
      </div>
    </Container>
  );
}
