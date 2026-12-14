import { getBrand, getLogin, type LoginSummary } from "@backcast/db";
import { Alert, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../../../components/app-shell.tsx";
import { LinkList, LinkListItem } from "../../../../../../../../../../components/list.tsx";
import { canManageConnections } from "../../../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../../../lib/connectors.ts";
import { GOOGLE_PRODUCTS } from "../../../../../../../../../../lib/oauth.ts";
import { skippedProduct } from "../../../../../../../../../../lib/oauth-copy.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Pick Google accounts" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The `login` and `skip` parameters the callback sends, checked: at most one per product. */
function signedIn(query: Record<string, string | string[] | undefined>) {
  const loginIds = [...new Set([query.login ?? []].flat())].filter((id) => UUID.test(id));
  const skips = [query.skip ?? []]
    .flat()
    .map((s) => s.split(":"))
    .flatMap(([product, reason]) =>
      product && reason && GOOGLE_PRODUCTS.includes(product) ? [{ product, reason }] : [],
    );
  if (loginIds.length > GOOGLE_PRODUCTS.length || skips.length > GOOGLE_PRODUCTS.length) {
    return null;
  }
  return { loginIds, skips };
}

/**
 * "Connect Google"'s second step: the logins one sign-in saved, a product each, each going on to
 * its own account picker, and the products skipped with why (Google didn't grant them, or their
 * login reached nothing or failed), each with a way to ask again.
 */
export default async function GoogleAccountsPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/connections/new/google/accounts">) {
  const { slug, brandId } = await params;
  const asked = signedIn(await searchParams);
  if (!UUID.test(brandId) || !asked) notFound();
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    // One query at a time: they share the transaction's connection.
    const logins: LoginSummary[] = [];
    for (const id of asked.loginIds) {
      const login = await getLogin(tx, id);
      if (login && GOOGLE_PRODUCTS.includes(login.provider)) logins.push(login);
    }
    logins.sort(
      (a, b) => GOOGLE_PRODUCTS.indexOf(a.provider) - GOOGLE_PRODUCTS.indexOf(b.provider),
    );
    return { brand, logins };
  });
  if (!found) notFound();
  const { brand, logins } = found;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/connections`);
  const name = (provider: string) => providerSetup(provider)?.name ?? provider;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}: connections
          </Link>
        }
        title="Pick Google accounts"
      />
      <Card className="flex max-w-xl flex-col gap-4">
        {asked.skips.map(({ product, reason }) => (
          <section key={product} aria-label={name(product)} className="flex flex-col gap-2">
            <Alert tone="warning" role="status">
              <strong className="font-semibold">{name(product)}.</strong>{" "}
              {skippedProduct(name(product), reason)}
            </Alert>
            <Button asChild variant="secondary" size="sm" className="self-start">
              <Link href={`${base}/new/google?product=${product}`}>
                Sign in again for {name(product)}
              </Link>
            </Button>
          </section>
        ))}
        {logins.length > 0 ? (
          <>
            <p className="text-sm text-text-2">
              Signed in with Google for {logins.length === 1 ? "this product" : "these products"}.
              Pick the accounts that belong to {brand.name} for each.
            </p>
            <LinkList label="Signed-in Google products">
              {logins.map((l) => (
                <LinkListItem
                  key={l.id}
                  href={`${base}/new/${l.id}`}
                  name={name(l.provider)}
                  detail={
                    providerSetup(l.provider)?.source === "table"
                      ? "Connect a tab"
                      : `Pick accounts · ${l.label}`
                  }
                />
              ))}
            </LinkList>
          </>
        ) : asked.skips.length === 0 ? (
          <p className="text-sm text-text-2">
            Nothing was signed in.{" "}
            <Link href={`${base}/new/google`} className="text-action underline underline-offset-2">
              Connect Google
            </Link>{" "}
            to start again.
          </p>
        ) : null}
      </Card>
    </>
  );
}
