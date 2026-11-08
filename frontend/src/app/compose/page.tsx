import { redirect } from "next/navigation";

/**
 * The composer IS the chat now — `/` is the one chat surface. Every old
 * link lands there, carrying the session deep-link when present.
 */
export default async function ComposeRedirect({
  searchParams,
}: {
  searchParams: Promise<{ s?: string }>;
}) {
  const { s } = await searchParams;
  redirect(s ? `/?s=${encodeURIComponent(s)}` : "/");
}
