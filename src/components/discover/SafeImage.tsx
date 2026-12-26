"use client";

import { useEffect, useState } from "react";
import { resolveMediaDisplayUrl } from "@/lib/media/urls";
import { MEDIA_PLACEHOLDER_IMAGE } from "@/lib/discover/media";

export function SafeImage({
  src,
  alt = "",
  className,
  loading = "lazy",
  fallbackSrc = MEDIA_PLACEHOLDER_IMAGE,
}: {
  src: string | null | undefined;
  alt?: string;
  className?: string;
  loading?: "lazy" | "eager";
  fallbackSrc?: string;
}) {
  const resolved = resolveMediaDisplayUrl(src) ?? fallbackSrc;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const shown = failedSrc === resolved ? fallbackSrc : resolved;
  useEffect(() => {
    setFailedSrc(null);
  }, [resolved]);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={className}
      src={shown}
      alt={alt}
      loading={loading}
      onError={() => {
        if (failedSrc === resolved) return;
        setFailedSrc(resolved);
      }}
    />
  );
}

export function AvatarImage({
  src,
  name,
  handle,
  className = "avatar",
  loading = "lazy",
}: {
  src?: string | null;
  name?: string | null;
  handle?: string | null;
  className?: string;
  loading?: "lazy" | "eager";
}) {
  const resolved = resolveMediaDisplayUrl(src);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [resolved]);
  if (resolved && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        className={className}
        src={resolved}
        alt=""
        loading={loading}
        onError={() => setFailed(true)}
      />
    );
  }
  const letter =
    (name ?? handle ?? "?")
      .replace(/^@+/, "")
      .trim()
      .slice(0, 1)
      .toUpperCase() || "?";
  return (
    <span className={`${className} avatar-fallback`} aria-hidden="true">
      {letter}
    </span>
  );
}
