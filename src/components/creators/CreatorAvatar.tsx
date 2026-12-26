"use client";

/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { resolveMediaDisplayUrl } from "@/lib/media/urls";

export function CreatorAvatar({
  src,
  name,
  handle,
  size = "md",
}: {
  src?: string | null;
  name?: string | null;
  handle?: string | null;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const [failed, setFailed] = useState(false);
  const cls = size === "md" ? "avatar" : `avatar ${size}`;
  const resolved = resolveMediaDisplayUrl(src);
  if (resolved && !failed) {
    return <img className={cls} src={resolved} alt="" onError={() => setFailed(true)} />;
  }
  const letter =
    (name ?? handle ?? "?")
      .replace(/^@+/, "")
      .trim()
      .slice(0, 1)
      .toUpperCase() || "?";
  return (
    <span
      className={`${cls} avatar-fallback`}
      aria-hidden="true"
      style={size === "xl" ? { fontSize: 28 } : size === "lg" ? { fontSize: 18 } : undefined}
    >
      {letter}
    </span>
  );
}
