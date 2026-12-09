// The time pages pick their date ranges from. The browser checks pin it with BACKCAST_E2E_NOW, so
// specs written against the demo year (which ends 2026-11-30) keep passing as the calendar moves
// on. A production build ignores it.

/** Now, or the pinned time when BACKCAST_E2E_NOW is set outside production. */
export function appNow(
  env: Record<string, string | undefined> = process.env,
  real: () => Date = () => new Date(),
): Date {
  const pinned = env.BACKCAST_E2E_NOW;
  if (!pinned || env.NODE_ENV === "production") return real();
  const date = new Date(pinned);
  if (Number.isNaN(date.getTime())) throw new Error(`BACKCAST_E2E_NOW is not a time: ${pinned}`);
  return date;
}
