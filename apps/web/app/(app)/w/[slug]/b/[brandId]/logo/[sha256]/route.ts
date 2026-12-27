import { getBrand, getBrandLogo } from "@backcast/db";
import { logoResponse, noLogo } from "../../../../../../../../lib/logo-response.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;

/**
 * A brand's logo for its team and its clients (ADR 0029, 0060): the same check a brand page makes, and only the logo
 * whose hash the URL names, so an old URL never serves a new logo and the answer can be kept.
 */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/w/[slug]/b/[brandId]/logo/[sha256]">,
) {
  const { slug, brandId, sha256 } = await params;
  if (!UUID.test(brandId) || !SHA256.test(sha256)) return noLogo();
  const ctx = await requireWorkspace(slug);
  const logo = await inWorkspace(
    ctx,
    async (tx) => ((await getBrand(tx, brandId)) ? getBrandLogo(tx, brandId) : null),
    { clients: "read" },
  );
  if (!logo || logo.sha256 !== sha256) return noLogo();
  return logoResponse(logo, "immutable");
}
