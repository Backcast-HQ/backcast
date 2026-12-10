import { SharedFrame } from "../../../components/shared-frame.tsx";

/**
 * Every share link that doesn't open: unknown, mistyped, revoked, expired, or for a brand that's
 * gone. One page for all of them, so it never says which.
 */
export default function SharedLinkNotFound() {
  return (
    <SharedFrame>
      <h1 className="font-display text-[26px] leading-tight font-bold tracking-[-0.02em] sm:text-[32px]">
        This link doesn&apos;t work
      </h1>
      <p className="max-w-[65ch] text-sm text-text-2">
        It may have been revoked or reached its end date, or it was copied only in part. Ask whoever
        sent it for a new one.
      </p>
    </SharedFrame>
  );
}
