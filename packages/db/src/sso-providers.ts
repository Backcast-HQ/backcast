// Identity providers (ADR 0064, migration 0127): who a host says may vouch for a workspace's people.
// The checks here are what keeps a provider's word to its own workspace and its own domains, so a
// host's plugin can't register one that reaches further, by mistake or otherwise.
import { X509Certificate } from "node:crypto";
import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { FAILED_SIGN_INS_AN_HOUR } from "./audit-sign-ins.ts";
import {
  auditSummary,
  auditTx,
  recordAudit,
  writeAudit,
  type AuditActor,
  type AuditClient,
  type AuditContext,
} from "./audit.ts";
import { hashToken, newToken } from "./one-time-tokens.ts";
import { auditEvents } from "./schema/audit-events.ts";
import { ssoDomains, ssoProviders, ssoRequests } from "./schema/sso.ts";
import { workspaces } from "./schema/tenancy.ts";
import { sessionHandoffs, workspaceSessions } from "./schema/workspace-sessions.ts";
import { postgresError } from "./tenant.ts";
import { retryDeadlock } from "./team.ts";
import { HANDOFF_SECONDS } from "./workspace-sessions.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** A provider the core won't have. Its message is plain, and safe to show whoever set it up. */
export class SsoRefusedError extends Error {
  override readonly name = "SsoRefusedError";
}

export interface SsoRegistration {
  workspaceId: string;
  /** The provider to change; left out, a new one is made. */
  providerId?: string;
  /** The identity provider's own entity ID, as it names itself in what it signs. */
  entityId: string;
  /** Where people are sent to sign in: https. */
  ssoUrl: string;
  /** Its signing certificate, PEM or bare base64. */
  certificate: string;
  /**
   * The domains whose addresses it may vouch for, such as "customer.example". The core can't check
   * who owns one: only pass a domain the customer has proved is theirs.
   */
  domains: readonly string[];
  /** What someone's first sign-in makes them. */
  defaultRole: "member" | "admin";
}

/** What the customer's identity provider is set up with. */
export interface SsoServiceProvider {
  entityId: string;
  acsUrl: string;
  metadataUrl: string;
}

export interface SsoProvider {
  id: string;
  workspaceId: string;
  workspaceSlug: string;
  entityId: string;
  ssoUrl: string;
  certificate: string;
  defaultRole: "member" | "admin";
  domains: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A DNS name of two labels or more, whose last isn't a number. */
const DOMAIN =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_DOMAINS = 50;

/** The one domain of an address: what follows its only @. Null for anything odd. */
export function emailDomain(email: string): string | null {
  const [name, domain, ...rest] = email.trim().toLowerCase().split("@");
  return name && domain && rest.length === 0 && DOMAIN.test(domain) ? domain : null;
}

/**
 * This install, as the provider `providerId` is told of it. Each has an entity ID of its own, so what
 * one identity provider signs for us is no use at another's address.
 */
export function ssoServiceProvider(providerId: string, env: Env = process.env): SsoServiceProvider {
  const base = env.BACKCAST_BASE_URL;
  if (!base) throw new Error("BACKCAST_BASE_URL must be set for sign-in through a provider");
  const metadataUrl = new URL(`/auth/sso/metadata/${providerId}`, base).href;
  return {
    entityId: metadataUrl,
    acsUrl: new URL(`/auth/sso/acs/${providerId}`, base).href,
    metadataUrl,
  };
}

const refuse = (message: string): never => {
  throw new SsoRefusedError(message);
};

/** A certificate as PEM, if its key can be trusted to sign; refused with why otherwise. */
function readCertificate(value: unknown, now: Date): string {
  if (typeof value !== "string" || value.length > 16_000) {
    return refuse("The certificate isn't one Backcast can read.");
  }
  const pems = value.match(/-----BEGIN [^-]+-----/g) ?? [];
  if (pems.length > 1 || pems.some((p) => p !== "-----BEGIN CERTIFICATE-----")) {
    return refuse("Give one certificate, and no private key.");
  }
  const body = value.replace(/-----(?:BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, "");
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(Buffer.from(body, "base64"));
  } catch {
    return refuse("The certificate isn't one Backcast can read.");
  }
  const { asymmetricKeyType: type, asymmetricKeyDetails: details } = cert.publicKey;
  // Only RSA: the library that checks signatures (ADR 0064) knows no elliptic curve ones, so a
  // provider with such a certificate could sign nobody in.
  if (type !== "rsa" || (details?.modulusLength ?? 0) < 2048) {
    return refuse("The certificate's key must be RSA, of at least 2048 bits.");
  }
  if (new Date(cert.validTo) <= now) refuse("The certificate has expired.");
  return cert.toString();
}

function readDomains(value: unknown): string[] {
  const list: unknown[] = Array.isArray(value) ? value : [];
  if (list.length === 0) refuse("Give at least one email domain.");
  if (list.length > MAX_DOMAINS) refuse(`A provider can have at most ${MAX_DOMAINS} domains.`);
  const domains = list.map((d) => {
    const domain = typeof d === "string" ? d.trim().toLowerCase() : "";
    return DOMAIN.test(domain)
      ? domain
      : refuse("An email domain must be a name such as customer.example.");
  });
  return [...new Set(domains)].sort();
}

interface Checked {
  entityId: string;
  ssoUrl: string;
  certificate: string;
  defaultRole: "member" | "admin";
}

function check(req: SsoRegistration, now: Date): { fields: Checked; domains: string[] } {
  if (typeof req !== "object" || req === null) refuse("Registering a provider needs its details.");
  if (typeof req.workspaceId !== "string" || !UUID.test(req.workspaceId)) {
    refuse("workspaceId must be a UUID.");
  }
  if (
    req.providerId !== undefined &&
    (typeof req.providerId !== "string" || !UUID.test(req.providerId))
  ) {
    refuse("providerId must be a UUID.");
  }
  const entityId = typeof req.entityId === "string" ? req.entityId.trim() : "";
  if (!entityId || entityId.length > 1024 || /[\p{Cc}<>]/u.test(entityId)) {
    refuse("The entity ID must be 1 to 1024 characters.");
  }
  const url = typeof req.ssoUrl === "string" ? URL.parse(req.ssoUrl.trim()) : null;
  if (url?.protocol !== "https:" || url.username || url.password || url.href.length > 2048) {
    return refuse("The sign-in address must start with https://.");
  }
  if (req.defaultRole !== "member" && req.defaultRole !== "admin") {
    refuse("People signing in for the first time can be members or admins.");
  }
  return {
    fields: {
      entityId,
      ssoUrl: url.href,
      certificate: readCertificate(req.certificate, now),
      defaultRole: req.defaultRole,
    },
    domains: readDomains(req.domains),
  };
}

export interface SsoProviderStore {
  /** Creates a provider, or changes `plugin`'s own. Throws SsoRefusedError for one it won't have. */
  register(
    plugin: string,
    request: SsoRegistration,
    audit: AuditContext | null,
  ): Promise<{ providerId: string }>;
  /** Removes `plugin`'s own provider. False when it has no such one. */
  remove(
    plugin: string,
    ref: { workspaceId: string; providerId: string },
    audit: AuditContext | null,
  ): Promise<boolean>;
  /** A provider by its id, unless its workspace is scheduled for deletion. */
  byId(providerId: string): Promise<SsoProvider | null>;
  /** The provider that may vouch for an address, by its domain alone. */
  forEmail(email: string): Promise<SsoProvider | null>;
  /** Notes what a provider is asked, for ten minutes: an answer must name it. */
  ask(request: {
    id: string;
    providerId: string;
    workspaceId: string;
    stateHash: string;
    returnPath: string;
  }): Promise<void>;
  /**
   * Takes a provider's answer: spends the request it names, right or wrong, and returns the token
   * the browser that asked presents on `host` (SsoSignIns.finish). Only for an address in the
   * provider's own domains. Nobody's account is looked at or made yet. Null when refused, never
   * saying why.
   */
  answered(
    provider: { id: string; workspaceId: string },
    answer: { requestId: string; email: string },
    host: string,
  ): Promise<string | null>;
  /** Notes a refused sign-in in the workspace's log, at most 20 an hour. */
  noteRefused(
    provider: { id: string; workspaceId: string; entityId: string },
    client: AuditClient,
  ): Promise<void>;
  /** The provider someone in the workspace signs in through: their domain's, or else its first. */
  forMember(workspaceId: string, email: string): Promise<SsoProvider | null>;
}

export function ssoProviderStore(db: NodePgDatabase): SsoProviderStore {
  const p = ssoProviders;
  const d = ssoDomains;
  const read = async (where: ReturnType<typeof eq>): Promise<SsoProvider[]> => {
    const rows = await db
      .select({
        id: p.id,
        workspaceId: p.workspaceId,
        workspaceSlug: workspaces.slug,
        entityId: p.entityId,
        ssoUrl: p.ssoUrl,
        certificate: p.certificate,
        defaultRole: p.defaultRole,
        domains: sql<string[]>`array(
          select x.domain from sso_domains x where x.provider_id = ${p.id} order by x.domain)`,
      })
      .from(p)
      .innerJoin(workspaces, eq(workspaces.id, p.workspaceId))
      // One scheduled for deletion takes no one (ADR 0039).
      .where(and(where, sql`${workspaces.deleteAfter} is null`))
      .orderBy(p.createdAt, p.id);
    return rows;
  };
  const target = (id: string, entityId: string) => ({
    type: "sso_provider",
    id,
    label: entityId,
  });
  return {
    async register(plugin, request, audit) {
      const { fields, domains } = check(request, new Date());
      const { workspaceId, providerId } = request;
      // Changing one ends its sessions, which a new password may be ending too.
      const save = () =>
        db.transaction(async (tx) => {
          if (audit) auditTx(tx, audit);
          // The workspace first, as everything that changes one does (team.ts).
          const [workspace] = await tx
            .select({ id: workspaces.id })
            .from(workspaces)
            .where(eq(workspaces.id, workspaceId))
            .for("no key update");
          if (!workspace) return refuse("There's no such workspace.");
          let id: string;
          if (providerId === undefined) {
            const [made] = await tx
              .insert(p)
              .values({ workspaceId, registeredBy: plugin, ...fields })
              .returning({ id: p.id });
            if (!made) throw new Error("the provider wasn't saved");
            id = made.id;
          } else {
            const [changed] = await tx
              .update(p)
              .set({ ...fields, updatedAt: sql`now()` })
              .where(
                and(
                  eq(p.id, providerId),
                  eq(p.workspaceId, workspaceId),
                  eq(p.registeredBy, plugin),
                ),
              )
              .returning({ id: p.id });
            if (!changed) return refuse("That workspace has no such provider.");
            id = changed.id;
            // What it vouched for may not have been the customer's: everyone signs in again.
            await tx.delete(workspaceSessions).where(eq(workspaceSessions.providerId, id));
            await tx.delete(sessionHandoffs).where(eq(sessionHandoffs.providerId, id));
            await tx.delete(ssoRequests).where(eq(ssoRequests.providerId, id));
            await tx.delete(d).where(eq(d.providerId, id));
          }
          const taken = await tx
            .select({ domain: d.domain })
            .from(d)
            .where(inArray(d.domain, domains));
          // Never whose it is.
          if (taken.length > 0) {
            return refuse(`Another provider already has ${taken.map((t) => t.domain).join(", ")}.`);
          }
          await tx
            .insert(d)
            .values(domains.map((domain) => ({ domain, workspaceId, providerId: id })));
          await recordAudit(
            tx,
            providerId === undefined ? "auth.sso_provider_added" : "auth.sso_provider_changed",
            target(id, fields.entityId),
          );
          return { providerId: id };
        });
      try {
        return await retryDeadlock(save);
      } catch (error) {
        // Two at once took one domain: the database lets one have it.
        if (postgresError(error)?.code === "23505") {
          return refuse("Another provider already has one of those domains.");
        }
        throw error;
      }
    },
    async remove(plugin, { workspaceId, providerId }, audit) {
      if (!UUID.test(workspaceId) || !UUID.test(providerId)) return false;
      return retryDeadlock(() =>
        db.transaction(async (tx) => {
          if (audit) auditTx(tx, audit);
          const [gone] = await tx
            .delete(p)
            .where(
              and(eq(p.id, providerId), eq(p.workspaceId, workspaceId), eq(p.registeredBy, plugin)),
            )
            .returning({ entityId: p.entityId });
          if (!gone) return false;
          await recordAudit(tx, "auth.sso_provider_removed", target(providerId, gone.entityId));
          return true;
        }),
      );
    },
    async byId(providerId) {
      if (!UUID.test(providerId)) return null;
      return (await read(eq(p.id, providerId)))[0] ?? null;
    },
    async forEmail(email) {
      const domain = emailDomain(email);
      if (!domain) return null;
      const mine = sql`${p.id} = (select x.provider_id from sso_domains x where x.domain = ${domain})`;
      return (await read(mine as ReturnType<typeof eq>))[0] ?? null;
    },
    async ask({ id, providerId, workspaceId, stateHash, returnPath }) {
      const q = ssoRequests;
      // Ones never answered. Anyone can ask, so this keeps the table to ten minutes' worth.
      await db.delete(q).where(lt(q.expiresAt, sql`now()`));
      await db.insert(q).values({ id, providerId, workspaceId, stateHash, returnPath });
    },
    async answered(provider, { requestId, email }, host) {
      const q = ssoRequests;
      const h = sessionHandoffs;
      // Spent first, in a statement of its own, so an answer works once whatever comes of it.
      const [asked] = await db
        .delete(q)
        .where(and(eq(q.id, requestId), eq(q.providerId, provider.id)))
        .returning({
          stateHash: q.stateHash,
          returnPath: q.returnPath,
          live: sql<boolean>`${q.expiresAt} > now()`,
        });
      const domain = emailDomain(email);
      if (!asked?.live || !domain) return null;
      const [allowed] = await db
        .select({ id: d.providerId })
        .from(d)
        .where(
          and(
            eq(d.domain, domain),
            eq(d.providerId, provider.id),
            eq(d.workspaceId, provider.workspaceId),
          ),
        );
      if (!allowed) return null;
      // Ones never presented, so no address is kept for longer than it takes.
      const out = and(isNotNull(h.ssoEmail), lt(h.expiresAt, sql`now()`));
      await retryDeadlock(async () => db.delete(h).where(out));
      const token = newToken();
      const made = db.insert(h).values({
        tokenHash: hashToken(token),
        stateHash: asked.stateHash,
        workspaceId: provider.workspaceId,
        ssoEmail: email.trim().toLowerCase(),
        ssoAnsweredAt: sql`now()`,
        host,
        providerId: provider.id,
        returnPath: asked.returnPath,
        expiresAt: sql`now() + make_interval(secs => ${HANDOFF_SECONDS})`,
      });
      try {
        await made;
      } catch (error) {
        // The provider was removed meanwhile.
        if (postgresError(error)?.code === "23503") return null;
        throw error;
      }
      return token;
    },
    async noteRefused({ id, workspaceId, entityId }, client) {
      await db.transaction(async (tx) => {
        // One at a time, so refusals at once can't pass the limit together.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`backcast:audit:sso:${workspaceId}`}))`,
        );
        const e = auditEvents;
        const [recent] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(e)
          .where(
            and(
              eq(e.workspaceId, workspaceId),
              eq(e.action, "auth.sso_refused"),
              sql`${e.at} > clock_timestamp() - interval '1 hour'`,
            ),
          );
        const before = recent?.n ?? 0;
        if (before >= FAILED_SIGN_INS_AN_HOUR) return;
        const variant = before + 1 < FAILED_SIGN_INS_AN_HOUR ? "refused" : "last";
        const summary = auditSummary("auth.sso_refused", variant);
        // Whoever tried hasn't shown who they are, and what they claimed isn't kept.
        const actor: AuditActor = { kind: "user", userId: null, name: null, email: null };
        const about = [target(id, entityId)];
        await writeAudit(tx, { workspaceId, actor }, "auth.sso_refused", summary, about, client);
      });
    },
    async forMember(workspaceId, email) {
      const all = await read(eq(p.workspaceId, workspaceId));
      const domain = emailDomain(email);
      return all.find((one) => domain !== null && one.domains.includes(domain)) ?? all[0] ?? null;
    },
  };
}

/** Identity providers for a host's plugin (plugin-api's CoreServices.sso). */
export interface SsoServices {
  /**
   * Creates a workspace's identity provider, or changes the one `providerId` names, and answers what
   * to set up at the customer's end. Rejects with an SsoRefusedError, whose message can be shown, for
   * one the core won't have. Changing one ends every sign-in made through it.
   */
  register(
    request: SsoRegistration,
  ): Promise<{ providerId: string; serviceProvider: SsoServiceProvider }>;
  /**
   * Removes one of your providers and ends every sign-in made through it. Resolves to whether there
   * was such a one.
   */
  remove(ref: { workspaceId: string; providerId: string }): Promise<boolean>;
}

/** `system` and `audit` are asked for on each call, in the web app and the worker alike. */
export function ssoServices(
  system: () => { sso: SsoProviderStore } | undefined,
  audit: (workspaceId: string) => Promise<AuditContext | null>,
  plugin: string,
  env: Env = process.env,
): SsoServices {
  const store = () => {
    const found = system()?.sso;
    if (!found) throw new Error("identity providers need DATABASE_SYSTEM_URL");
    return found;
  };
  // Asked before the change's transaction. A bad id is the store's to refuse.
  const log = (id: unknown) =>
    typeof id === "string" && UUID.test(id) ? audit(id) : Promise.resolve(null);
  return {
    async register(request) {
      const { providerId } = await store().register(
        plugin,
        request,
        await log((request as SsoRegistration | null)?.workspaceId),
      );
      return { providerId, serviceProvider: ssoServiceProvider(providerId, env) };
    },
    remove: async (ref) => store().remove(plugin, ref, await log(ref.workspaceId)),
  };
}
