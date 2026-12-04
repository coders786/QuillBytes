"use client";

import { useEffect, useState } from "react";
import { fetchStorageObjectUrl, storageUrl } from "@/lib/api";

/**
 * Renders a backend-stored artifact (page scan, AI crop, PDF preview) by
 * fetching its bytes through the SAME serialized request queue as every
 * other backend call, then serving them from an object URL.
 *
 * Why not plain <img src="/storage/...">: on serverless hosting, browser
 * subresource requests are routed independently and can land on a fresh
 * function instance whose ephemeral storage does not contain the artifact
 * (random 404s). Routing the bytes through the queue keeps them on the
 * warm instance that owns the session data.
 */
export function BackendImage({
  path,
  alt,
  className,
  style,
}: {
  path: string | null | undefined;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!path) {
      setSrc(null);
      setFailed(false);
      return;
    }
    let cancelled = false;
    setFailed(false);
    setSrc(null);
    fetchStorageObjectUrl(storageUrl(path))
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  if (failed) {
    return (
      <div
        role="img"
        aria-label={`${alt} (artifact unavailable)`}
        className={
          className
            ? `${className} flex items-center justify-center text-xs text-slate-400`
            : "flex items-center justify-center text-xs text-slate-400"
        }
        style={style}
      >
        artifact unavailable — retry the page
      </div>
    );
  }

  if (!src) {
    return (
      <div
        role="img"
        aria-label={`${alt} (loading)`}
        className={
          className
            ? `${className} flex items-center justify-center`
            : "flex items-center justify-center"
        }
        style={style}
      >
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-slate-600" />
      </div>
    );
  }

  return <img src={src} alt={alt} className={className} style={style} />;
}
