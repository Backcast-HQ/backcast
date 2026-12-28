"use client";

import { Button } from "@backcast/ui";
import { useParams } from "next/navigation";

/**
 * The way back from a workspace's not-found and error pages, which aren't told whose they are: the
 * workspace's Brands, on this page's address. A plain link, so it starts the page afresh. With
 * workspace subdomains, proxy.ts sends /w/<slug> on to the workspace's own host.
 */
export function WorkspaceHomeLink() {
  const { slug } = useParams<{ slug: string }>();
  return (
    <Button asChild variant="secondary">
      <a href={`/w/${encodeURIComponent(slug)}`}>Go to this workspace&apos;s brands</a>
    </Button>
  );
}
