import type { Metadata, Viewport } from "next";
import "./globals.css";
import ServiceWorkerHost from "@/components/chat/ServiceWorkerHost";

export const metadata: Metadata = {
  title: "QuillBytes — chat your docs into existence",
  description:
    "The whole app is one chat: tell Quill what to make — a paper, a letter, notes — send a photo when it asks, and it builds, checks, remembers and delivers the print-ready PDF — all by conversation.",
  // THE SHELL LAWS (#89): installable (manifest + QuillMark icon) and
  // theme-matched so the browser chrome never fights the app's zinc ramp.
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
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
  themeColor: "#f4f4f5",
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
    <html lang="en" suppressHydrationWarning>
      <body className="bg-white text-zinc-900 antialiased" suppressHydrationWarning>
        {children}
        {/* The offline shell (#89): registers the service worker that lets
            the app open with no internet at all. Renders nothing. */}
        <ServiceWorkerHost />
      </body>
    </html>
  );
}
