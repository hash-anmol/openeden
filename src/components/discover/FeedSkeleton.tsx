export function DiscoverMasonrySkeleton({ cards = 8 }: { cards?: number }) {
  const items = Array.from({ length: cards }, (_, index) => index);
  return (
    <div className="masonry" aria-hidden="true">
      {items.map((index) => (
        <div className="post-card discover-skeleton-card" key={index}>
          <div className="discover-skeleton-row">
            <span className="discover-skeleton-avatar" />
            <span className="discover-skeleton-col">
              <span className="discover-skeleton-line" style={{ width: "58%" }} />
              <span className="discover-skeleton-line sm" style={{ width: "38%" }} />
            </span>
          </div>
          <span className="discover-skeleton-line" style={{ width: "94%" }} />
          <span className="discover-skeleton-line" style={{ width: "82%" }} />
          <span className="discover-skeleton-line" style={{ width: "66%" }} />
          <div className="discover-skeleton-row" style={{ marginTop: 4 }}>
            <span className="discover-skeleton-line sm" style={{ width: "22%" }} />
            <span className="discover-skeleton-line sm" style={{ width: "22%" }} />
            <span className="discover-skeleton-line sm" style={{ width: "22%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function DiscoverFeedSkeleton() {
  return (
    <div role="status" aria-label="Loading posts">
      <DiscoverMasonrySkeleton cards={8} />
    </div>
  );
}

export function DiscoverPageSkeleton() {
  return (
    <main className="page" id="page-discover" aria-busy="true">
      <div role="status" aria-label="Loading Discover">
        <div className="search-row">
          <div className="search-wrap discover-skeleton-search">
            <span className="discover-skeleton-line" style={{ width: 160, height: 14 }} />
          </div>
        </div>
        <div className="chips-row">
          {[92, 126, 142, 102, 146, 78].map((width, index) => (
            <span
              className="discover-skeleton-line"
              key={index}
              style={{ width, height: 32, borderRadius: 9 }}
            />
          ))}
        </div>
        <div className="feed-meta">
          <span className="discover-skeleton-line sm" style={{ width: 300 }} />
        </div>
        <DiscoverMasonrySkeleton cards={8} />
      </div>
    </main>
  );
}
