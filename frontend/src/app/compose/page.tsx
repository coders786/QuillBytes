"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** The composer now lives in the chat home — send old links there. */
export default function ComposeRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/");
  }, [router]);
  return null;
}
