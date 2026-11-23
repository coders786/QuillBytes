import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "QuillBit — chat your docs into existence",
  description:
    "The whole app is one chat: tell Quill what to make — a paper, a letter, notes — send a photo when it asks, and it builds, checks, remembers and delivers the print-ready PDF — all by conversation.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // THE ACCIDENTAL-ZOOM GUARD (#81, user report: the whole app blown up to
  // a giant scale — "what is this??"): a touchscreen pinch or double-tap
  // zoomed the app into an unusable giant. One quill, one scale.
  maximumScale: 1,
  userScalable: false,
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
