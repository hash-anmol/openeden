"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function DiscoverError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();

  useEffect(() => {
    void error;
  }, [error]);

  return (
    <main className="page" id="page-discover">
      <div className="empty-state" role="alert" style={{ marginTop: 24 }}>
        <h3>Couldn&apos;t load the Discover feed</h3>
        <p>
          {error?.message
            ? "The feed query failed. Check the database connection and try again."
            : "Something went wrong while loading posts."}
        </p>
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          <button type="button" className="btn sm primary" onClick={() => reset()}>
            Try again
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              router.refresh();
              reset();
            }}
          >
            Reload feed
          </button>
        </div>
      </div>
    </main>
  );
}
