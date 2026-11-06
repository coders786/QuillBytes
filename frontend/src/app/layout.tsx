import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SonarDocs — Papers, made by chatting",
  description:
    "Chat with SonarDocs to make exam papers, marksheets and more — in English, Sindhi or Urdu.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-white text-[#18181B] antialiased">{children}</body>
    </html>
  );
}
