import { SharedFrame } from "../../../components/shared-frame.tsx";
import { askFrame } from "../../../lib/frame.ts";
import { currentCustomHost } from "../../../lib/workspace-session.ts";

/**
 * Every share link that doesn't open: unknown, mistyped, revoked, expired, or for a brand that's
 * gone. One page for all of them, so it never says which. On a custom domain (ADR 0063) it's in that
 * workspace's frame, by name: a link that doesn't open has no logo to serve.
 */
export default async function SharedLinkNotFound() {
  const at = await currentCustomHost();
  const frame = at && (await askFrame({ id: at.workspaceId, slug: at.slug }));
  return (
    <SharedFrame frame={frame && { ...frame, logo: null, src: "" }}>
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
