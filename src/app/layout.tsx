import type { Metadata, Viewport } from "next";
import { DM_Sans } from "next/font/google";
import { SITE } from "@/lib/constants";
import { MetaPixel } from "@/components/analytics/MetaPixel";
import { GoogleAnalytics } from "@/components/analytics/GoogleAnalytics";
import { StructuredData } from "@/components/analytics/StructuredData";
import "./globals.css";

// DM Sans throughout — headings and body both. Hierarchy comes from weight and size rather than
// from a second typeface, as it did under the brand manual's single-family Kumbh Sans.
//
// Variable, so `weight` is deliberately omitted: that ships the whole 100-1000 axis in one file
// instead of a static cut per weight, and it means `font-extrabold` (800) is a real cut rather
// than a synthesised one.
const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: {
    default: `Dental Supplies & Equipment Philippines | ${SITE.name}`,
    template: `%s | ${SITE.shortName}`,
  },
  description: SITE.description,
  applicationName: SITE.name,
  keywords: [
    "dental supplies Philippines",
    "dental equipment Philippines",
    "buy dental supplies online",
    "dental consumables",
    "dental instruments Philippines",
    "orthodontic supplies Philippines",
    "R&R Newtech Dental",
  ],
  authors: [{ name: SITE.legalName, url: SITE.url }],
  // No canonical, og:url or og:title here: every page that doesn't set its own inherits this object,
  // and would tell Google and Facebook that it is the homepage. Next fills og:title and
  // og:description from each page's own title and description.
  openGraph: {
    type: "website",
    locale: "en_PH",
    siteName: SITE.name,
  },
  twitter: { card: "summary_large_image" },
  robots: { index: true, follow: true },
  // Favicon + Apple touch icon are file-based: src/app/icon.png & src/app/apple-icon.png.
  // Next.js auto-generates the <link> tags, so no manual `icons` entry is needed here.
};

export const viewport: Viewport = {
  themeColor: "#2d3791",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
};

/**
 * Root layout: document shell only. The storefront chrome (header, footer, cart) lives in
 * src/app/(store)/layout.tsx so that the admin route group can opt out of it entirely.
 */
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-PH" className={`${dmSans.variable} h-full`}>
      <body className="min-h-full bg-bg text-fg antialiased">
        <MetaPixel />
        <GoogleAnalytics />
        <StructuredData />
        {children}
      </body>
    </html>
  );
}
