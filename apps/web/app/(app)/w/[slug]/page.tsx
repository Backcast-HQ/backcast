import { BrandTile } from "../../../../components/brand-logo.tsx";
import { logoUrl } from "../../../../lib/brand-theme.ts";
import { listBrands } from "@backcast/db";
import { Button } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../components/empty-state.tsx";
import { LinkList, LinkListItem } from "../../../../components/list.tsx";
import { frameTitle } from "../../../../lib/frame-title.ts";
import { isClient } from "../../../../lib/clients.ts";
import { canAddBrands } from "../../../../lib/tenancy-forms.ts";
import { ownTitle } from "../../../../lib/page-title.ts";
import { inWorkspace, requireWorkspace } from "../../../../lib/workspace.ts";
import { workspacePath } from "../../../../lib/workspace-hosts.ts";

export async function generateMetadata({ params }: PageProps<"/w/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug).catch(() => null);
  if (!ctx) return { title: "Brands" };
  const frame = await frameTitle(slug);
  return {
    title: frame ? ownTitle("Brands", frame, null) : ownTitle("Brands", ctx.workspace.name),
  };
}

/** The workspace's brands: name, reporting currency and time zone. */
export default async function BrandsPage({ params }: PageProps<"/w/[slug]">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const brands = await inWorkspace(ctx, (tx) => listBrands(tx), { clients: "read" });
  const addBrand = canAddBrands(ctx.workspace.role) ? (
    <Button asChild size="sm" variant={brands.length > 0 ? "secondary" : "primary"}>
      <Link href={workspacePath(ctx.workspace.slug, `/brands/new`)}>Add a brand</Link>
    </Button>
  ) : null;
  return (
    <>
      <PageHeader
        eyebrow={ctx.workspace.name}
        title="Brands"
        actions={brands.length > 0 ? addBrand : null}
      />
      {brands.length > 0 ? (
        <LinkList label="Brands">
          {brands.map((c) => (
            <LinkListItem
              key={c.id}
              href={workspacePath(ctx.workspace.slug, `/b/${c.id}`)}
              name={c.name}
              tile={
                <BrandTile
                  name={c.name}
                  logo={logoUrl(workspacePath(ctx.workspace.slug, `/b/${c.id}`), c.logo)}
                  background={c.logoBackground}
                />
              }
              detail={`${c.reportingCurrency} · ${c.reportingTimeZone.replaceAll("_", " ")}`}
            />
          ))}
        </LinkList>
      ) : (
        <EmptyState title="No brands yet" action={addBrand}>
          {isClient(ctx.workspace.role)
            ? "Brands shared with you will show here. Ask the team that invited you if you expected one."
            : "Brands in this workspace will show here, with their reporting currency and time zone."}
        </EmptyState>
      )}
    </>
  );
}
