// Email a plugin sends to people outside the workspace (CR-25, ADR 0059): who it may
// go to, what may dress it, the limits on it and the unsubscribe link every copy carries. An
// address is used for the send and never stored: what's kept is a hash under the workspace's own
// key (the vault), so an opt-out holds and nothing else can be read back.
import { brandTheme } from "@backcast/branding";
import { appBaseUrl, clipName, type EmailAttachment, type EmailBrand } from "@backcast/core/email";
import { and, eq, gte, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { createHash } from "node:crypto";
import { hashSecret } from "./api-keys.ts";
import { openWorkspace } from "./plugin-refusals.ts";
import { outsideRecipients, pluginEmails } from "./schema/plugin-emails.ts";
import { brandLogos, brands, memberships, users } from "./schema/tenancy.ts";
import type { Vault } from "./secrets/vault.ts";
import type { TenantDatabase } from "./tenant.ts";

type BrandLogoImage = NonNullable<EmailBrand["logo"]>;

/** One PDF attached to every copy. */
export interface PluginEmailAttachment {
  /** Ends in .pdf: letters, numbers, spaces and simple punctuation, up to 100 characters. */
  filename: string;
  content: Uint8Array;
}

/**
 * Outside recipients allowed, over every plugin and kind together, since a kind is only a name:
 * per workspace in an hour, and to one address from a workspace in a day. The install's hourly
 * limit is PLUGIN_EMAIL_CAP's.
 */
export const OUTSIDE_EMAIL_CAP = { workspacePerHour: 100, addressPerDay: 10 };
export const MAX_OUTSIDE_ADDRESSES = 20;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const LOCAL = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*";
const LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?";
/** One bare address: no name, no comment, no list, no quoted part and no address literal. */
const ADDRESS = new RegExp(
  `^(?=.{3,254}$)(?=[^@]{1,64}@)${LOCAL}@(?:${LABEL}\\.)+(?!\\d+$)${LABEL}$`,
);
const FILENAME = /^[\p{L}\p{N}][\p{L}\p{N} .,()&'_-]{0,95}\.pdf$/iu;
/** Anything in a sender's name that could break a header or pass for an address or a link. */
const UNSAFE_NAME = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>"@\\:/[\]]/u;

export const isAddress = (value: unknown): value is string =>
  typeof value === "string" && ADDRESS.test(value);

/** The parts of a send that only one going outside may have, checked. */
export interface OutsideRequest {
  /** As given, each once whatever its case. */
  addresses: string[];
  brandId: string | null;
  fromName: string | null;
  replyTo: string | null;
  attachment: { filename: string; content: Buffer } | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Checks what only an outside send takes. `fail` throws; its messages never repeat an address. */
export function checkOutside(
  email: {
    to: { emails: readonly string[] };
    brandId?: string;
    fromName?: string;
    replyTo?: string;
    attachment?: PluginEmailAttachment;
  },
  fail: (message: string) => never,
): OutsideRequest {
  const { emails } = email.to;
  if (!Array.isArray(emails) || emails.length < 1 || emails.length > MAX_OUTSIDE_ADDRESSES) {
    fail(`to.emails must hold 1 to ${MAX_OUTSIDE_ADDRESSES} addresses`);
  }
  const addresses = new Map<string, string>();
  emails.forEach((value: unknown, i: number) => {
    const address = typeof value === "string" ? value.trim() : value;
    if (!isAddress(address)) return fail(`to.emails[${i}] isn't an email address`);
    if (!addresses.has(address.toLowerCase())) addresses.set(address.toLowerCase(), address);
  });
  if (email.brandId !== undefined && !UUID.test(String(email.brandId))) {
    fail("brandId must be a brand's id");
  }
  let fromName: string | null = null;
  if (email.fromName !== undefined) {
    fromName = typeof email.fromName === "string" ? email.fromName.trim() : "";
    // clipName cuts what a mail program might make a link of: a name it changes isn't a name.
    if (!fromName || UNSAFE_NAME.test(fromName) || clipName(fromName) !== fromName) {
      fail("fromName must be a plain name of 1 to 60 characters, with no address or link in it");
    }
  }
  if (email.replyTo !== undefined && !isAddress(email.replyTo)) {
    fail("replyTo must be an email address");
  }
  return {
    addresses: [...addresses.values()],
    brandId: email.brandId ?? null,
    fromName,
    replyTo: email.replyTo ?? null,
    attachment: email.attachment === undefined ? null : checkPdf(email.attachment, fail),
  };
}

function checkPdf(
  attachment: PluginEmailAttachment,
  fail: (message: string) => never,
): { filename: string; content: Buffer } {
  const { filename, content } = attachment ?? {};
  if (typeof filename !== "string" || !FILENAME.test(filename)) {
    fail("attachment.filename must be a plain file name ending in .pdf");
  }
  if (!(content instanceof Uint8Array)) fail("attachment.content must be the file's bytes");
  if (content.byteLength > MAX_ATTACHMENT_BYTES) fail("attachment.content must be at most 10 MB");
  // A copy, so what was checked is what's sent.
  const bytes = Buffer.from(content);
  // The marks every PDF starts and ends with; some writers leave a little after the end.
  const pdf =
    bytes.subarray(0, 5).toString("latin1") === "%PDF-" &&
    bytes.subarray(-2048).includes("%%EOF", 0, "latin1");
  if (!pdf) fail("attachment.content isn't a PDF");
  return { filename, content: bytes };
}

/** An address as the store sees it: hashed, with its unsubscribe link's two halves. */
export interface OutsideRecipient {
  hash: string;
  id: string;
  secret: string;
}

/** The id of an address's row: always the same for the same plugin, kind and hash. */
function recipientId(plugin: string, kind: string, hash: string): string {
  const digest = createHash("sha256").update(`${plugin}\0${kind}\0${hash}`).digest("hex");
  return (BigInt(`0x${digest}`) % 36n ** 16n).toString(36).padStart(16, "0");
}

/**
 * Each address's hash and link, in the workspace, as the app role: the vault's keys are read under
 * RLS. The link's secret is made from the same keys, so it's the same in every email and only its
 * hash is stored.
 */
export async function outsideRecipientsFor(
  tenant: TenantDatabase,
  vault: Pick<Vault, "fingerprint">,
  workspaceId: string,
  plugin: string,
  kind: string,
  addresses: readonly string[],
): Promise<OutsideRecipient[]> {
  return tenant.withWorkspace(workspaceId, async (tx) => {
    const out: OutsideRecipient[] = [];
    for (const address of addresses) {
      const hash = await vault.fingerprint(tx, address.toLowerCase(), "outside-email:address");
      const id = recipientId(plugin, kind, hash);
      const secret = await vault.fingerprint(tx, id, "outside-email:unsubscribe");
      out.push({ hash, id, secret: secret.slice("fp1.".length) });
    }
    return out;
  });
}

export interface OutsideReservation {
  workspaceId: string;
  plugin: string;
  kind: string;
  recipients: readonly OutsideRecipient[];
  brandId: string | null;
  replyTo: string | null;
}

export type OutsideReserved =
  | { outcome: "limited" | "not_needed"; emailId: string; unsubscribed: number }
  | {
      outcome: "send";
      emailId: string;
      workspaceName: string;
      /** The ids of the recipients it goes to: those who haven't unsubscribed. */
      sendTo: ReadonlySet<string>;
      unsubscribed: number;
      brand: { name: string; accent: string | null; logo: BrandLogoImage | null } | null;
    };

/** plugin_emails and outside_recipients for a send outside, as backcast_system. */
export interface OutsideMailStore {
  /**
   * In one transaction, one outside send at a time on the install: checks the workspace, who
   * replies go to and the brand, leaves out who has unsubscribed, checks the limits, and records
   * the send with its recipients' hashes. `fail` throws for a request that can't be made.
   */
  reserve(
    send: OutsideReservation,
    installPerHour: number,
    fail: (message: string) => never,
  ): Promise<OutsideReserved>;
  /** Marks who a send failed for, by hash, and "failed" when it failed for everyone. */
  finish(emailId: string, failed: readonly string[], everyone: boolean): Promise<void>;
}

export function outsideMailStore(db: NodePgDatabase): OutsideMailStore {
  const p = pluginEmails;
  const r = outsideRecipients;
  return {
    async reserve(send, installPerHour, fail) {
      const { workspaceId, plugin, kind, recipients } = send;
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended('plugin_emails:outside', 0))`,
        );
        const workspace = await openWorkspace(tx, workspaceId);
        if (send.replyTo !== null) {
          // Someone on the team: a client (ADR 0060) reads its reports and answers for none of them.
          const [member] = await tx
            .select({ id: users.id })
            .from(memberships)
            .innerJoin(users, eq(users.id, memberships.userId))
            .where(
              and(
                eq(memberships.workspaceId, workspaceId),
                eq(sql`lower(${users.email})`, send.replyTo.toLowerCase()),
                eq(users.emailVerified, true),
                ne(memberships.role, "client"),
              ),
            );
          if (!member)
            fail("replyTo must be the confirmed address of someone on the workspace's team");
        }
        const brand = send.brandId === null ? null : await findBrand(tx, workspaceId, send.brandId);
        if (send.brandId !== null && !brand) fail("no active brand in this workspace has that id");

        const record = async (
          result: "sent" | "limited" | "not_needed",
          outside: string[] = [],
        ) => {
          const [made] = await tx
            .insert(p)
            .values({ workspaceId, plugin, kind, audience: "outside", outside, result })
            .returning({ id: p.id });
          if (!made) throw new Error("plugin_emails returned no row");
          return made.id;
        };
        const stopped = new Set(
          (
            await tx
              .select({ id: r.id })
              .from(r)
              .where(
                and(
                  eq(r.workspaceId, workspaceId),
                  inArray(
                    r.id,
                    recipients.map((x) => x.id),
                  ),
                  isNotNull(r.unsubscribedAt),
                ),
              )
          ).map((x) => x.id),
        );
        const going = recipients.filter((x) => !stopped.has(x.id));
        const unsubscribed = stopped.size;
        if (going.length === 0) {
          return { outcome: "not_needed", emailId: await record("not_needed"), unsubscribed };
        }

        // Everyone a send was tried for counts, whether or not it went: a mistyped list costs the
        // install's good name with mail providers as much as one that arrives.
        const tried = and(eq(p.audience, "outside"), inArray(p.result, ["sent", "failed"]));
        const count = sql<number>`coalesce(sum(cardinality(${p.outside})), 0)::int`;
        const lastHour = gte(p.createdAt, sql`now() - interval '1 hour'`);
        const [inWorkspace] = await tx
          .select({ n: count })
          .from(p)
          .where(and(tried, lastHour, eq(p.workspaceId, workspaceId)));
        const [onInstall] = await tx.select({ n: count }).from(p).where(and(tried, lastHour));
        const hashes = going.map((x) => x.hash);
        const often = await tx.execute(sql`
          select h from ${p}, unnest(${p.outside}) h
          where ${tried} and ${p.workspaceId} = ${workspaceId}
            and ${p.createdAt} >= now() - interval '1 day' and ${inArray(sql`h`, hashes)}
          group by h having count(*) >= ${OUTSIDE_EMAIL_CAP.addressPerDay}
          limit 1`);
        if (
          (inWorkspace?.n ?? 0) + going.length > OUTSIDE_EMAIL_CAP.workspacePerHour ||
          (onInstall?.n ?? 0) + going.length > installPerHour ||
          often.rows.length > 0
        ) {
          return { outcome: "limited", emailId: await record("limited"), unsubscribed };
        }
        await tx
          .insert(r)
          .values(
            going.map((x) => ({
              workspaceId,
              id: x.id,
              plugin,
              kind,
              addressHash: x.hash,
              secretHash: hashSecret(x.secret),
            })),
          )
          .onConflictDoNothing();
        return {
          outcome: "send",
          emailId: await record("sent", hashes),
          workspaceName: workspace.name,
          sendTo: new Set(going.map((x) => x.id)),
          unsubscribed,
          brand,
        };
      });
    },
    async finish(emailId, failed, everyone) {
      if (failed.length === 0) return;
      await db
        .update(p)
        .set({ outsideFailed: [...failed], ...(everyone ? { result: "failed" as const } : {}) })
        .where(eq(p.id, emailId));
    },
  };
}

type Tx = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];

async function findBrand(tx: Tx, workspaceId: string, brandId: string) {
  const [row] = await tx
    .select({
      name: brands.name,
      accent: brands.accentColor,
      background: brands.logoBackground,
      contentType: brandLogos.contentType,
      bytes: brandLogos.bytes,
    })
    .from(brands)
    .leftJoin(
      brandLogos,
      and(eq(brandLogos.workspaceId, brands.workspaceId), eq(brandLogos.brandId, brands.id)),
    )
    .where(
      and(eq(brands.workspaceId, workspaceId), eq(brands.id, brandId), isNull(brands.archivedAt)),
    );
  if (!row) return null;
  return {
    name: row.name,
    accent: row.accent,
    logo:
      row.bytes && row.contentType
        ? { contentType: row.contentType, content: row.bytes, background: row.background }
        : null,
  };
}

/** The brand as the email's layout takes it: its name, logo and light accent. */
export function emailBrand(brand: {
  name: string;
  accent: string | null;
  logo: BrandLogoImage | null;
}): EmailBrand {
  const theme = brand.accent ? brandTheme(brand.accent) : null;
  return {
    name: clipName(brand.name),
    logo: brand.logo,
    ...(theme
      ? { button: { background: theme.light.action, text: theme.light["action-text"] } }
      : {}),
  };
}

/**
 * An address's unsubscribe page, and the address a mail program's one click posts to. The page is on
 * the workspace's custom domain when it has one (`origin`, ADR 0063). The one click never is: whoever
 * runs a domain could let it lapse, or ignore what's posted there, and an opt-out must always work.
 */
export function unsubscribeUrls(
  env: Readonly<Record<string, string | undefined>>,
  recipient: OutsideRecipient,
  origin: string | null = null,
): { page: string; oneClick: string } {
  const base = appBaseUrl(env);
  if (!base) throw new Error("email outside a workspace needs BACKCAST_BASE_URL");
  const token = `${recipient.id}_${recipient.secret}`;
  return {
    page: `${origin ?? base}/unsubscribe/${token}`,
    oneClick: `${base}/api/unsubscribe/${token}`,
  };
}

export const pdfAttachment = (file: { filename: string; content: Buffer }): EmailAttachment => ({
  ...file,
  contentType: "application/pdf",
});
