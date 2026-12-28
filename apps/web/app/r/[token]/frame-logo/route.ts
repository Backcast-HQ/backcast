import { getBrand } from "@backcast/db";
import { appNow } from "../../../../lib/clock.ts";
import { getDb, getSystemDb } from "../../../../lib/db.ts";
import { askFrame } from "../../../../lib/frame.ts";
import { imageResponse, noLogo } from "../../../../lib/logo-response.ts";
import { resolveShareLink } from "../../../../lib/shared-view.ts";
import { currentCustomHost } from "../../../../lib/workspace-session.ts";

/**
 * The logo of the host's frame around a share link's page (ADR 0063), from this address and not the
 * host's. The token is checked as the page checks it, and opening it isn't a view.
 */
export async function GET(_request: Request, { params }: RouteContext<"/r/[token]/frame-logo">) {
  const { token } = await params;
  const only = (await currentCustomHost())?.workspaceId ?? null;
  const scope = await resolveShareLink({ system: getSystemDb() }, token, appNow(), only);
  if (!scope) return noLogo();
  const brand = await getDb().tenant.withWorkspace(scope.workspaceId, (tx) =>
    getBrand(tx, scope.brandId),
  );
  if (!brand) return noLogo();
  const about = { id: scope.workspaceId, slug: scope.workspaceSlug };
  const frame = await askFrame(about, { id: brand.id, name: brand.name });
  return frame?.logo ? imageResponse(frame.logo, "private, no-store") : noLogo();
}
