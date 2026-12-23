import Link from "next/link";

export function PlaceholderPage({
  title,
  description,
  stats,
  ticket,
  sample,
}: {
  title: string;
  description: string;
  stats?: { label: string; value: string }[];
  ticket: string;
  sample?: { title: string; href: string; meta?: string }[];
}) {
  return (
    <div className="foundation-placeholder">
      <div>
        <span className="foundation-badge">Foundation shell · {ticket}</span>
      </div>
      <h1>{title}</h1>
      <p>{description}</p>
      {stats ? (
        <div className="foundation-stat-row">
          {stats.map((s) => (
            <div className="foundation-stat" key={s.label}>
              <b>{s.value}</b>
              <span>{s.label}</span>
            </div>
          ))}
        </div>
      ) : null}
      {sample?.length ? (
        <div className="panel" style={{ borderRadius: 14, padding: "12px 16px", maxWidth: 720 }}>
          <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>Seeded data wired to Postgres</div>
          {sample.map((item) => (
            <div key={item.href} style={{ display: "flex", gap: 12, padding: "6px 0", borderTop: "1px solid var(--line)" }}>
              <Link href={item.href}>{item.title}</Link>
              {item.meta ? <span style={{ marginLeft: "auto", color: "var(--muted)", fontSize: 12 }}>{item.meta}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
