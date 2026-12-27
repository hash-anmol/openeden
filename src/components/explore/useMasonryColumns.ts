"use client";

import { useSyncExternalStore } from "react";

export function masonryColumnsForWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return 4;
  if (width >= 1440) return 4;
  if (width >= 1200) return 3;
  if (width >= 768) return 2;
  return 1;
}

function subscribeViewport(callback: () => void) {
  window.addEventListener("resize", callback);
  return () => window.removeEventListener("resize", callback);
}

function getViewportColumnsSnapshot(): number {
  return masonryColumnsForWidth(window.innerWidth);
}

function getServerColumnsSnapshot(): number {
  return 4;
}

export function useMasonryColumns(): number {
  return useSyncExternalStore(
    subscribeViewport,
    getViewportColumnsSnapshot,
    getServerColumnsSnapshot,
  );
}
