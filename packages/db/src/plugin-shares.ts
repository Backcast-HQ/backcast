// Published reports and share links for plugins (CR-24, ADR 0059): which saved
// reports have a published version, and links to them that a plugin makes and revokes. Every read
// and write is the app role in the one workspace the plugin names, under RLS; the system role only
// finds which workspace a link is in. The web app and the worker both offer it.
import { appBaseUrl } from "@backcast/core/email";
import { readDefinition } from "@backcast/reporting";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import {
  openWorkspace,
  PluginRefusedError,
  refuseInSession,
  refuseReadOnly,
  type PluginChangeDeps,
} from "./plugin-refusals.ts";
import type { AuditContext } from "./audit.ts";
import { reports, reportVersions } from "./schema/reports.ts";
import { brands } from "./schema/tenancy.ts";
import type { Vault } from "./secrets/vault.ts";
import { createShareLink, revokeShareLink, SHARE_LABEL_MAX } from "./share-links.ts";
import type { ScopedTx, TenantDatabase } from "./tenant.ts";

/** A saved report with a published version, as a plugin sees it. */
export interface PublishedReportSummary {
  reportId: string;
  brandId: string;
  brandName: string;
  /** The published version's name. */
  name: string;
  /** Its pages, in order. */
  tabs: { id: string; name: string }[];
  /** The published version's number: 1, 2 and so on. */
  version: number;
  publishedAt: Date;
}

/** A share link a plugin asks for. */
export interface PluginShareLinkRequest {
  workspaceId: string;
  /** A saved report with a published version; the link always shows the latest one. */
  reportId: string;
  /** What the team sees it called, 1 to 80 characters. */
  label: string;
  /** When it stops working; without one, it works until it's revoked. */
  expiresAt?: Date;
}

/** A share link a plugin made. */
export interface PluginShareLink {
  /** Names the link, to revoke it. Not secret. */
  linkId: string;
  /** The address to send people. Anyone with it can open the report: never log it. */
  url: string;
  /** The same page's path, `/r/<token>`, for a renderer that opens it at an internal address. */
  path: string;
}

/** `CoreServices.shareLinks`. */
export interface PluginShareLinkServices {
  create(link: PluginShareLinkRequest): Promise<PluginShareLink>;
  revoke(linkId: string): Promise<boolean>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_ID = /^[a-z0-9]{16}$/;

/**
 * The workspace's saved reports with a published version, on brands that aren't archived, by brand
 * then report name. One this release can't read is left out: its share page wouldn't open either.
 */
export async function listPublishedReports(
  tx: ScopedTx,
  brandId?: string,
): Promise<PublishedReportSummary[]> {
  const rows = await tx
    .select({
      reportId: reports.id,
      brandId: reports.brandId,
      brandName: brands.name,
      name: reportVersions.name,
      definition: reportVersions.definition,
      version: reports.publishedVersion,
      publishedAt: reportVersions.savedAt,
    })
    .from(reports)
    .innerJoin(
      brands,
      and(eq(brands.workspaceId, reports.workspaceId), eq(brands.id, reports.brandId)),
    )
    .innerJoin(
      reportVersions,
      and(
        eq(reportVersions.workspaceId, reports.workspaceId),
        eq(reportVersions.reportId, reports.id),
        eq(reportVersions.version, reports.publishedVersion),
      ),
    )
    .where(and(isNull(brands.archivedAt), brandId ? eq(reports.brandId, brandId) : undefined))
    .orderBy(asc(brands.name), asc(reportVersions.name), asc(reports.id));
  return rows.flatMap(({ definition, version, ...row }) => {
    const read = readDefinition(definition);
    if (!read.ok || version === null) return [];
    const tabs = read.definition.tabs.map((t) => ({ id: t.id, name: t.name }));
    return [{ ...row, version, tabs }];
  });
}

/** `CoreServices.reports.published`: nothing for an id that isn't one. */
export async function publishedReports(
  tenant: TenantDatabase,
  workspaceId: string,
  brandId?: string,
): Promise<PublishedReportSummary[]> {
  if (brandId !== undefined && !UUID.test(brandId)) return [];
  return tenant.withWorkspace(workspaceId, (tx) => listPublishedReports(tx, brandId));
}

/** The brand of a report with a published version, on a brand that isn't archived; null for none. */
export async function publishedReportBrand(tx: ScopedTx, reportId: string): Promise<string | null> {
  const [row] = await tx
    .select({ brandId: reports.brandId })
    .from(reports)
    .innerJoin(
      brands,
      and(eq(brands.workspaceId, reports.workspaceId), eq(brands.id, reports.brandId)),
    )
    .where(
      and(eq(reports.id, reportId), isNull(brands.archivedAt), isNotNull(reports.publishedVersion)),
    );
  return row?.brandId ?? null;
}

export interface PluginShareLinkDeps extends PluginChangeDeps {
  tenant: TenantDatabase;
  /** Made on first use, so a missing master key fails a link, not startup. */
  vault: () => Pick<Vault, "encrypt" | "decrypt">;
  /** Finds a link's workspace, or undefined without DATABASE_SYSTEM_URL. */
  system: () =>
    | { pluginShareLinkWorkspace(plugin: string, linkId: string): Promise<string | null> }
    | undefined;
  /**
   * The workspace's custom domain (ADR 0063: CustomHosts.originFor), or null for the shared host.
   * Never rejects, and is asked outside any transaction.
   */
  originFor?: (workspaceId: string) => Promise<string | null>;
  /** What a link made or revoked is logged as (AuditGate.system, ADR 0061), asked beforehand. */
  audit: (workspaceId: string) => Promise<AuditContext | null>;
  env?: Readonly<Record<string, string | undefined>>;
  now?: () => Date;
}

/** The brand of a report that can be shared, or an error saying why it can't. */
async function shareableBrand(tx: ScopedTx, reportId: string): Promise<string> {
  const [report] = await tx
    .select({ brandId: reports.brandId, published: reports.publishedVersion })
    .from(reports)
    .innerJoin(
      brands,
      and(eq(brands.workspaceId, reports.workspaceId), eq(brands.id, reports.brandId)),
    )
    .where(and(eq(reports.id, reportId), isNull(brands.archivedAt)));
  if (!report) throw new PluginRefusedError("no report in this workspace has that id");
  if (report.published === null) {
    throw new PluginRefusedError("a report must be published before it's shared");
  }
  return report.brandId;
}

/** The `shareLinks` core service for one plugin: it makes links, and revokes only its own. */
export function pluginShareLinkServices(
  deps: PluginShareLinkDeps,
  pluginName: string,
): PluginShareLinkServices {
  return {
    async create(link) {
      const label = typeof link?.label === "string" ? link.label.trim().replace(/\s+/g, " ") : "";
      if (!label || label.length > SHARE_LABEL_MAX) {
        throw new RangeError(`label must be 1 to ${SHARE_LABEL_MAX} characters`);
      }
      if (typeof link.reportId !== "string" || !UUID.test(link.reportId)) {
        throw new RangeError("reportId must be a report's id");
      }
      const { expiresAt } = link;
      if (
        expiresAt !== undefined &&
        !(expiresAt instanceof Date && Number.isFinite(expiresAt.getTime()))
      ) {
        throw new RangeError("expiresAt must be a date");
      }
      const base = appBaseUrl(deps.env ?? process.env);
      if (!base) throw new Error("a share link needs BACKCAST_BASE_URL");
      await refuseInSession(deps);
      // The host is asked first, outside the transaction, so a slow answer holds nothing open.
      const workspace = await deps.tenant.withWorkspace(link.workspaceId, (tx) =>
        openWorkspace(tx, link.workspaceId),
      );
      await refuseReadOnly(deps, workspace);
      const audit = await deps.audit(link.workspaceId);
      const origin = (await deps.originFor?.(link.workspaceId)) ?? base;
      const make = async (tx: ScopedTx) => {
        await openWorkspace(tx, link.workspaceId);
        return createShareLink(
          tx,
          deps.vault(),
          link.workspaceId,
          {
            brandId: await shareableBrand(tx, link.reportId),
            view: { kind: "saved_report", id: link.reportId, controls: {} },
            label,
            expiresAt: expiresAt ?? null,
            plugin: pluginName,
          },
          (deps.now ?? (() => new Date()))(),
        );
      };
      const { linkId, token } = await deps.tenant.withWorkspace(link.workspaceId, make, { audit });
      const path = `/r/${token}`;
      return { linkId, url: `${origin}${path}`, path };
    },
    async revoke(linkId) {
      if (typeof linkId !== "string" || !LINK_ID.test(linkId)) return false;
      await refuseInSession(deps);
      const system = deps.system();
      if (!system) throw new Error("revoking a share link needs DATABASE_SYSTEM_URL");
      const workspaceId = await system.pluginShareLinkWorkspace(pluginName, linkId);
      if (!workspaceId) return false;
      // Open in a read-only workspace too: cutting off access must always work.
      const audit = await deps.audit(workspaceId);
      return deps.tenant.withWorkspace(
        workspaceId,
        (tx) =>
          revokeShareLink(tx, workspaceId, linkId, {
            plugin: pluginName,
            ...(deps.now ? { now: deps.now() } : {}),
          }),
        { audit },
      );
    },
  };
}
