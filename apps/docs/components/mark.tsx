// The Confluence mark at nav size: the three-line version, as in the favicon. The full mark and the
// sizing rule live in `Mark` in @backcast/ui, which the docs don't depend on.
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg className="tp-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#1F4A3F" />
      <path
        d="M7 7.5C13.5 7.5 14.5 16 20 16M7 16H20M7 24.5C13.5 24.5 14.5 16 20 16"
        fill="none"
        stroke="#E8EEEA"
        strokeWidth={2.4}
        strokeLinecap="round"
      />
      <path d="M19 16H25" fill="none" stroke="#E8EEEA" strokeWidth={3.6} strokeLinecap="round" />
    </svg>
  );
}
