import { getBrand, listHiddenConnectors, listLogins } from "@backcast/db";
import { Alert, Badge, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConnectHeader } from "../../../../../../../../../components/connect-header.tsx";
import { Picker } from "../../../../../../../../../components/oauth-sign-in.tsx";
import { connectStepTitle } from "../../../../../../../../../lib/connect-steps.ts";
import { canManageConnections } from "../../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../../lib/connectors.ts";
import { GOOGLE_PRODUCTS, OAUTH_PROVIDERS } from "../../../../../../../../../lib/oauth.ts";
import { OAUTH_OUTCOMES } from "../../../../../../../../../lib/oauth-copy.ts";
import { ownValue } from "../../../../../../../../../lib/own-value.ts";
import { canSignIn, signInChoices } from "../../../../../../../../../lib/sign-in-apps.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: connectStepTitle("Connect Google", 2) };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Said beside YouTube: its grant is one channel's, which can be a Brand Account's. */
const YOUTUBE_NOTE =
  "Signs in as one channel. If the channel belongs to a Brand Account, Google asks you to pick it, and the other products would read as that Brand Account too: connect YouTube on its own instead.";

/**
 * "Connect Google": tick the Google products to connect for the brand, then sign in with Google
 * once for all their scopes (the start route), then pick accounts for each. A product the
 * workspace already has a working login for is marked. `?product=` ticks products to start with.
 * Owners and admins only; anyone else gets a 404.
 */
export default async function ConnectGooglePage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/connections/new/google">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const query = await searchParams;
  const asked = [query.product ?? []].flat();
  const outcome = ownValue(OAUTH_OUTCOMES, query.oauth);
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    // One query at a time: they share the transaction's connection.
    const signedIn: Record<string, string | undefined> = {};
    for (const p of GOOGLE_PRODUCTS) {
      signedIn[p] = (await listLogins(tx, p)).find((l) => l.status === "ok")?.label;
    }
    // The products the workspace hid on its Integrations page aren't offered.
    const hidden = new Set(await listHiddenConnectors(tx));
    return { brand, signedIn, hidden, choices: await signInChoices(tx, "ga4") };
  });
  if (!found) notFound();
  const { brand, signedIn, hidden, choices } = found;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/connections`);
  const products = GOOGLE_PRODUCTS.flatMap((id) => {
    if (hidden.has(id)) return [];
    const setup = providerSetup(id);
    return setup ? [{ id, name: setup.name }] : [];
  });

  return (
    <>
      <ConnectHeader brandName={brand.name} connections={base} step={2} title="Connect Google" />
      <Card className="flex max-w-xl flex-col gap-4">
        {outcome ? (
          <Alert tone="warning" role="status">
            {outcome}
          </Alert>
        ) : null}
        {canSignIn(choices) ? (
          <form method="get" action="/api/connect/start/google" className="flex flex-col gap-4">
            <p className="text-sm text-text-2">
              Tick the Google products to connect for {brand.name}. You sign in with Google once,
              for all of them, then pick accounts for each.
            </p>
            <input type="hidden" name="slug" value={ctx.workspace.slug} />
            <input type="hidden" name="brandId" value={brand.id} />
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">Google products</legend>
              <ul className="divide-y divide-sunken rounded-lg border border-border bg-surface">
                {products.map((p) => {
                  const login = signedIn[p.id];
                  const note =
                    p.id === "youtube" ? YOUTUBE_NOTE : OAUTH_PROVIDERS[p.id]?.fullAccessReason;
                  return (
                    <li key={p.id}>
                      <label className="flex min-h-14 cursor-pointer items-start gap-3 px-4 py-3 hover:bg-canvas">
                        <input
                          type="checkbox"
                          name="product"
                          value={p.id}
                          defaultChecked={asked.includes(p.id)}
                          className="mt-0.5 size-4 shrink-0 accent-(--action)"
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium">{p.name}</span>
                            {login ? <Badge tone="success">Signed in</Badge> : null}
                          </span>
                          {login ? (
                            <span className="text-xs break-words text-text-2">
                              The workspace has a working login: {login}. Tick it to sign in again
                              or as someone else.
                            </span>
                          ) : null}
                          {note ? <span className="text-xs text-muted">{note}</span> : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
            <Picker
              id="oauth-app"
              name="app"
              label="Google client"
              help="The OAuth client to sign in through."
              choices={choices.apps}
            />
            <Button type="submit" className="sm:self-start">
              Sign in with Google
            </Button>
            <p className="text-xs text-muted">
              Backcast only reads data, and asks Google only for the products you tick. Google Tag
              Manager has no reporting data, so it isn&apos;t listed.
            </p>
          </form>
        ) : (
          <p className="text-sm text-text-2">
            To sign in with Google, add a Google client in{" "}
            <Link
              href={workspacePath(ctx.workspace.slug, "/settings/integrations")}
              className="text-action underline underline-offset-2"
            >
              Integrations
            </Link>
            .
          </p>
        )}
        <p className="text-sm text-text-2">
          Or connect one product at a time, or paste credentials, from{" "}
          <Link href={`${base}/new`} className="text-action underline underline-offset-2">
            Add a connection
          </Link>
          .
        </p>
      </Card>
    </>
  );
}
