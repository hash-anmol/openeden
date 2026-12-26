export function BrandMark({
  size = 16,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M50 10C31 10 13 19 13 37c0 5.8 2.9 10.5 7.7 13.3C23 42 29 34.5 38.5 29.5 30 36.5 25.5 45 24 54.9c3.8 1.7 8 2.6 12 2.6C54 57.5 57 34 50 10z" />
    </svg>
  );
}
