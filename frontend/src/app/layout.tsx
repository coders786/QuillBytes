import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SonarDocs — chat your docs into existence",
  description:
    "The whole app is one chat: tell the AI what to make — a paper, a letter, notes — send a photo when it asks, and it builds, checks, remembers and delivers the print-ready PDF — all by conversation.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/**
 * Root layout — deliberately BARE. The chat (the entire product) renders
 * full-bleed in muted monochrome and provides its own slim chrome; the
 * advanced pages (/memory, /batches/[id]/review) carry the legacy
 * header/footer themselves via LegacyHeader / LegacyFooter.
 */
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-zinc-100 text-zinc-900 antialiased">{children}</body>
    </html>
  );
}
