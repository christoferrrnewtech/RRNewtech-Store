import type { Metadata } from "next";

// Here rather than on the page, which is a client component and can't export metadata.
export const metadata: Metadata = {
  title: "Your cart",
  robots: { index: false, follow: true },
};

export default function CartLayout({ children }: { children: React.ReactNode }) {
  return children;
}
