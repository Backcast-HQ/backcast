// Email from plugins through the core's own email setup (cloud request CR-22; ADR 0039, "Amended
// at build: email from plugins"). A plugin names a workspace's owners, its members or one member,
// or addresses outside it (CR-25, ADR 0059: outside-mail.ts). For members it gives no address; the core looks them up, sends each one their own copy in its usual layout,
// counts them toward hourly limits per plugin and kind, and records every send in plugin_emails.
// The web app and the worker both offer it, through the same function, as backcast_system.
import {
  appBaseUrl,
  clipName,
  noticeEmail,
  workspaceBaseUrl,
  type EmailMessage,
} from "@backcast/core/email";
import { and, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  checkOutside,
  emailBrand,
  outsideMailStore,
  outsideRecipientsFor,
  pdfAttachment,
  unsubscribeUrls,
  type OutsideMailStore,
  type OutsideRequest,
  type PluginEmailAttachment,
} from "./outside-mail.ts";
import {
  openWorkspace,
  refuseInSession,
  refuseReadOnly,
  type PluginChangeDeps,
} from "./plugin-refusals.ts";
import {
  pluginEmails,
  type PluginEmailAudience,
  type PluginEmailResult,
} from "./schema/plugin-emails.ts";
import { memberships, users, workspaces } from "./schema/tenancy.ts";
import type { Vault } from "./secrets/vault.ts";
import type { TenantDatabase } from "./tenant.ts";

/**
 * Who a plugin's email goes to: the workspace's owners; its members, which is the team and never the
 * clients it reports to (ADR 0060); one person in it, a client if the plugin means one; or 1 to 20
 * addresses outside it (ADR 0059).
 */
export type PluginEmailTo =
  "owners" | "members" | { userId: string } | { emails: readonly string[] };

/** An email a plugin asks the core to send. */
export interface PluginEmail {
  workspaceId: string;
  to: PluginEmailTo;
  /**
   * The plugin's name for this kind of email, such as "support-change" or "trial-ending": 1 to 64
   * of a-z, 0-9, - and _, starting with a letter or digit. Each kind has limits of its own.
   */
  kind: string;
  /** One line, up to 200 characters. */
  subject: string;
  /** 1 to 20 paragraphs of plain text, each up to 2,000 characters. Never read as markup. */
  paragraphs: readonly string[];
  /**
   * One button: a label up to 60 characters, and a link that's an https URL or a path (`/settings`)
   * on the workspace's own address.
   */
  button?: { label: string; href: string };
  /** With `to.emails` only: the brand whose name, logo and accent the email wears. */
  brandId?: string;
  /**
   * With `to.emails` only: the name beside the sending address ("Acme Agency"), a plain name of up
   * to 60 characters. The address is always the install's own.
   */
  fromName?: string;
  /** With `to.emails` only: where replies go, the confirmed address of someone on the team. */
  replyTo?: string;
  /** With `to.emails` only: one PDF of up to 10 MB. */
  attachment?: PluginEmailAttachment;
}

/**
 * What a plugin's send did. "sent": it went to at least one recipient. "failed": it went to none
 * of them. "limited": an hourly limit was reached, so nothing was sent. "off": email isn't set up.
 * "not_needed": nobody to send to (no owners, that user isn't a member, or everyone outside has
 * unsubscribed).
 */
export type PluginEmailOutcome = PluginEmailResult;

export interface PluginEmailReceipt {
  outcome: PluginEmailOutcome;
  /** The record's id in plugin_emails. */
  emailId: string;
  /** How many people it went to. */
  sent: number;
  /** How many it couldn't be sent to. */
  failed: number;
  /** With `to.emails`: how many were left out because they've unsubscribed from this kind. */
  unsubscribed?: number;
}

/** A plugin's send as the core recorded it. */
export interface PluginEmailRecord {
  emailId: string;
  workspaceId: string;
  plugin: string;
  kind: string;
  audience: PluginEmailAudience;
  /** The members it was addressed to, by user id. */
  recipients: string[];
  /** Those it couldn't be sent to. */
  failed: string[];
  /** With `to.emails`: how many it was addressed to, and how many it failed for. No addresses. */
  outside: number;
  outsideFailed: number;
  outcome: PluginEmailOutcome;
  createdAt: Date;
}

/**
 * Recipients allowed in an hour for one plugin's kind of email: in a workspace, and on the whole
 * install. Each member an email goes to counts as one.
 */
export const PLUGIN_EMAIL_CAP = {
  workspace: 100,
  // A hosted install with many workspaces raises it with BACKCAST_PLUGIN_EMAILS_PER_HOUR.
  install(env: Readonly<Record<string, string | undefined>>): number {
    const set = Number(env.BACKCAST_PLUGIN_EMAILS_PER_HOUR);
    return Number.isInteger(set) && set > 0 ? set : 1000;
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KIND = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// Control characters, which could break a header or hide text, other than tabs and newlines.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;

/** Thrown for a request that fails the checks: nothing is recorded or sent. */
export class PluginEmailError extends Error {
  override readonly name = "PluginEmailError";
}

interface CheckedEmail {
  workspaceId: string;
  audience: PluginEmailAudience;
  userId: string | null;
  kind: string;
  subject: string;
  paragraphs: string[];
  button: { label: string; href: string } | null;
  /** Set when it goes to addresses outside the workspace. */
  outside: OutsideRequest | null;
}

function fail(message: string): never {
  throw new PluginEmailError(message);
}

/** Checks a plugin's request, rejecting with a message a developer can act on. */
export function checkPluginEmail(email: PluginEmail): CheckedEmail {
  if (typeof email !== "object" || email === null) fail("send needs an email to send");
  if (typeof email.workspaceId !== "string" || !UUID.test(email.workspaceId)) {
    fail("workspaceId must be a workspace's id");
  }
  let audience: PluginEmailAudience;
  let userId: string | null = null;
  let outside: OutsideRequest | null = null;
  if (email.to === "owners" || email.to === "members") {
    audience = email.to;
  } else if (typeof email.to === "object" && email.to !== null && "emails" in email.to) {
    audience = "outside";
    outside = checkOutside({ ...email, to: email.to }, fail);
  } else if (typeof email.to === "object" && email.to !== null) {
    if (typeof email.to.userId !== "string" || !UUID.test(email.to.userId)) {
      fail("to.userId must be a user's id");
    }
    audience = "user";
    userId = email.to.userId;
  } else {
    fail('to must be "owners", "members", { userId } or { emails }');
  }
  if (!outside) {
    for (const only of ["brandId", "fromName", "replyTo", "attachment"] as const) {
      if (email[only] !== undefined) fail(`${only} is only for email to addresses (to.emails)`);
    }
  }
  if (typeof email.kind !== "string" || !KIND.test(email.kind)) {
    fail("kind must be 1 to 64 of a-z, 0-9, - and _, starting with a letter or digit");
  }
  const subject = typeof email.subject === "string" ? email.subject.trim() : "";
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject) || CONTROL.test(subject)) {
    fail("subject must be one line of 1 to 200 characters");
  }
  if (!Array.isArray(email.paragraphs) || email.paragraphs.length < 1) {
    fail("paragraphs must hold 1 to 20 paragraphs");
  }
  if (email.paragraphs.length > 20) fail("paragraphs must hold 1 to 20 paragraphs");
  const paragraphs = email.paragraphs.map((p) => (typeof p === "string" ? p.trim() : ""));
  if (paragraphs.some((p) => !p || p.length > 2000 || CONTROL.test(p))) {
    fail("each paragraph must be text of 1 to 2,000 characters");
  }
  let button: CheckedEmail["button"] = null;
  if (email.button !== undefined) {
    const label = typeof email.button?.label === "string" ? email.button.label.trim() : "";
    const href = typeof email.button?.href === "string" ? email.button.href.trim() : "";
    if (!label || label.length > 60 || /[\r\n]/.test(label) || CONTROL.test(label)) {
      fail("button.label must be one line of 1 to 60 characters");
    }
    if (!isHttpsUrl(href) && !isPath(href)) {
      fail("button.href must be an https URL or a path starting with / (not //)");
    }
    button = { label, href };
  }
  return {
    workspaceId: email.workspaceId,
    audience,
    userId,
    kind: email.kind,
    subject,
    paragraphs,
    button,
    outside,
  };
}

function isHttpsUrl(href: string): boolean {
  try {
    const url = new URL(href);
    return url.protocol === "https:" && href.startsWith("https://");
  } catch {
    return false;
  }
}

function isPath(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//") && !href.includes("\\") && !/\s/.test(href);
}

/** What the store hands back once it's counted and recorded a send that may go. */
type Reserved =
  | { outcome: "limited" | "not_needed"; emailId: string }
  | {
      outcome: "send";
      emailId: string;
      workspaceName: string;
      workspaceSlug: string;
      recipients: { userId: string; email: string }[];
    };

/** plugin_emails, as backcast_system: the counting, the record and the listing. */
export interface PluginMailStore {
  /** Sends to addresses outside a workspace (ADR 0059). */
  outside: OutsideMailStore;
  /**
   * Looks up the recipients and, under a lock per plugin and kind, checks the hourly limits, then
   * records the send: as "limited" or "not_needed" when it won't go, otherwise as "sent" with its
   * recipients, to be marked by `finish` once sending's done.
   */
  reserve(
    plugin: string,
    email: CheckedEmail,
    caps: { workspace: number; install: number },
  ): Promise<Reserved>;
  /** Records a send that never got as far as counting (email isn't set up). */
  record(plugin: string, email: CheckedEmail, result: "off"): Promise<string>;
  /** Marks who a reserved send failed for, and "failed" when it failed for everyone. */
  finish(emailId: string, failed: readonly string[], everyone: boolean): Promise<void>;
  /** A workspace's sends from one plugin, newest first, since `since` if given (up to 500). */
  list(plugin: string, workspaceId: string, since?: Date): Promise<PluginEmailRecord[]>;
}

/** The id an insert ... returning gave back: it always gives one row. */
function insertedId(made: { id: string } | undefined): string {
  if (!made) throw new Error("plugin_emails returned no row");
  return made.id;
}

export function pluginMailStore(db: NodePgDatabase): PluginMailStore {
  const p = pluginEmails;
  const row = (plugin: string, email: CheckedEmail) => ({
    workspaceId: email.workspaceId,
    plugin,
    kind: email.kind,
    audience: email.audience,
  });
  return {
    outside: outsideMailStore(db),
    async reserve(plugin, email, caps) {
      return db.transaction(async (tx) => {
        // One send at a time per plugin and kind, so two can't both slip under a limit.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`plugin_emails:${plugin}:${email.kind}`}, 0))`,
        );
        const [workspace] = await tx
          .select({ name: workspaces.name, slug: workspaces.slug })
          .from(workspaces)
          .where(eq(workspaces.id, email.workspaceId));
        if (!workspace) fail("no workspace has that id");
        const found = await tx
          .select({ userId: memberships.userId, email: users.email })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(
            and(
              eq(memberships.workspaceId, email.workspaceId),
              email.audience === "owners" ? eq(memberships.role, "owner") : undefined,
              // The team, never the clients it reports to (ADR 0060): a host that means a client
              // names them, with { userId }.
              email.audience === "members" ? ne(memberships.role, "client") : undefined,
              email.userId ? eq(memberships.userId, email.userId) : undefined,
            ),
          )
          .orderBy(memberships.userId);
        const insert = async (result: PluginEmailResult, recipients: string[] = []) => {
          const [made] = await tx
            .insert(p)
            .values({ ...row(plugin, email), recipients, result })
            .returning({ id: p.id });
          return insertedId(made);
        };
        if (found.length === 0)
          return { outcome: "not_needed", emailId: await insert("not_needed") };
        const hourAgo = sql`now() - interval '1 hour'`;
        const counted = sql<number>`coalesce(sum(cardinality(${p.recipients}) - cardinality(${p.failed})), 0)::int`;
        const tried = and(
          eq(p.plugin, plugin),
          eq(p.kind, email.kind),
          inArray(p.result, ["sent", "failed"]),
          gte(p.createdAt, hourAgo),
        );
        const [inWorkspace] = await tx
          .select({ n: counted })
          .from(p)
          .where(and(tried, eq(p.workspaceId, email.workspaceId)));
        const [onInstall] = await tx.select({ n: counted }).from(p).where(tried);
        if (
          (inWorkspace?.n ?? 0) + found.length > caps.workspace ||
          (onInstall?.n ?? 0) + found.length > caps.install
        ) {
          return { outcome: "limited", emailId: await insert("limited") };
        }
        const emailId = await insert(
          "sent",
          found.map((r) => r.userId),
        );
        return {
          outcome: "send",
          emailId,
          workspaceName: workspace.name,
          workspaceSlug: workspace.slug,
          recipients: found,
        };
      });
    },
    async record(plugin, email, result) {
      const [made] = await db
        .insert(p)
        .values({ ...row(plugin, email), result })
        .returning({ id: p.id });
      return insertedId(made);
    },
    async finish(emailId, failed, everyone) {
      if (failed.length === 0) return;
      await db
        .update(p)
        .set({ failed: [...failed], ...(everyone ? { result: "failed" as const } : {}) })
        .where(eq(p.id, emailId));
    },
    async list(plugin, workspaceId, since) {
      if (!UUID.test(workspaceId)) return [];
      const rows = await db
        .select()
        .from(p)
        .where(
          and(
            eq(p.plugin, plugin),
            eq(p.workspaceId, workspaceId),
            since ? gte(p.createdAt, since) : undefined,
          ),
        )
        .orderBy(desc(p.createdAt))
        .limit(500);
      return rows.map((r) => ({
        emailId: r.id,
        workspaceId: r.workspaceId,
        plugin: r.plugin,
        kind: r.kind,
        audience: r.audience,
        recipients: r.recipients,
        failed: r.failed,
        outside: r.outside.length,
        outsideFailed: r.outsideFailed.length,
        outcome: r.result,
        createdAt: r.createdAt,
      }));
    },
  };
}

export interface PluginMailDeps extends PluginChangeDeps {
  /**
   * What a send outside the workspace needs: its keys, to hash addresses (ADR 0059). Asked for
   * only then, so member email works without a master key.
   */
  outside?: () => { tenant: TenantDatabase; vault: Pick<Vault, "fingerprint"> };
  /**
   * The workspace's custom domain (ADR 0063: CustomHosts.originFor), or null for the shared host.
   * Never rejects, and is asked outside any transaction.
   */
  originFor?: (workspaceId: string) => Promise<string | null>;
  /** The system database's store, or undefined without DATABASE_SYSTEM_URL. */
  system: () => { pluginMail: PluginMailStore } | undefined;
  canSend: () => boolean;
  send: (message: EmailMessage) => Promise<void>;
  env?: Readonly<Record<string, string | undefined>>;
  /** Told of each send that failed, by the error's class alone. */
  onError?: (error: unknown) => void;
}

/** The `mail` core service for one plugin (CoreServices.mail): sends and lists only its own. */
export function pluginMailServices(
  deps: PluginMailDeps,
  pluginName: string,
): {
  send(email: PluginEmail): Promise<PluginEmailReceipt>;
  sent(workspaceId: string, since?: Date): Promise<PluginEmailRecord[]>;
} {
  const store = () => {
    const found = deps.system()?.pluginMail;
    if (!found) throw new Error("email from a plugin needs DATABASE_SYSTEM_URL");
    return found;
  };
  /** One copy each to addresses outside the workspace, each with its own unsubscribe link. */
  const sendOutside = async (
    mail: PluginMailStore,
    checked: CheckedEmail,
    outside: OutsideRequest,
    env: Readonly<Record<string, string | undefined>>,
  ): Promise<PluginEmailReceipt> => {
    const { workspaceId, kind } = checked;
    const { tenant, vault } = deps.outside?.() ?? {};
    if (!tenant || !vault) throw new Error("email outside a workspace isn't offered here");
    await refuseInSession(deps);
    await refuseReadOnly(
      deps,
      await tenant.withWorkspace(workspaceId, (tx) => openWorkspace(tx, workspaceId)),
    );
    const none = { sent: 0, failed: 0, unsubscribed: 0 };
    if (!deps.canSend()) {
      return { outcome: "off", emailId: await mail.record(pluginName, checked, "off"), ...none };
    }
    const recipients = await outsideRecipientsFor(
      tenant,
      vault,
      workspaceId,
      pluginName,
      kind,
      outside.addresses,
    );
    const reserved = await mail.outside.reserve(
      {
        workspaceId,
        plugin: pluginName,
        kind,
        recipients,
        brandId: outside.brandId,
        replyTo: outside.replyTo,
      },
      PLUGIN_EMAIL_CAP.install(env),
      fail,
    );
    const { emailId, unsubscribed } = reserved;
    if (reserved.outcome !== "send") {
      return { ...none, outcome: reserved.outcome, emailId, unsubscribed };
    }
    const { button } = checked;
    const origin = (await deps.originFor?.(workspaceId)) ?? null;
    const failed: string[] = [];
    let sent = 0;
    for (const [i, address] of outside.addresses.entries()) {
      const recipient = recipients[i];
      if (!recipient || !reserved.sendTo.has(recipient.id)) continue;
      const links = unsubscribeUrls(env, recipient, origin);
      const notice = noticeEmail({
        to: address,
        subject: checked.subject,
        paragraphs: checked.paragraphs,
        // A reader outside has no way into the workspace: a path is on the shared address, or the
        // workspace's custom domain, where share links open.
        ...(button
          ? {
              button: isPath(button.href)
                ? { ...button, href: `${origin ?? appBaseUrl(env) ?? ""}${button.href}` }
                : button,
            }
          : {}),
        footer: `${clipName(reserved.workspaceName) || "A workspace"} sent you this with Backcast.`,
        ...(reserved.brand ? { brand: emailBrand(reserved.brand) } : {}),
        unsubscribeUrl: links.page,
      });
      const attachments = [
        ...(notice.attachments ?? []),
        ...(outside.attachment ? [pdfAttachment(outside.attachment)] : []),
      ];
      try {
        await deps.send({
          ...notice,
          ...(outside.fromName ? { fromName: outside.fromName } : {}),
          ...(outside.replyTo ? { replyTo: outside.replyTo } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
          // One click in the reader's mail program (RFC 8058).
          headers: {
            "List-Unsubscribe": `<${links.oneClick}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        });
        sent++;
      } catch (error) {
        deps.onError?.(error);
        failed.push(recipient.hash);
      }
    }
    await mail.outside.finish(emailId, failed, sent === 0);
    return {
      outcome: sent === 0 ? "failed" : "sent",
      emailId,
      sent,
      failed: failed.length,
      unsubscribed,
    };
  };
  return {
    async send(email) {
      const checked = checkPluginEmail(email);
      const env = deps.env ?? process.env;
      const mail = store();
      if (checked.outside) return sendOutside(mail, checked, checked.outside, env);
      if (!deps.canSend()) {
        return {
          outcome: "off",
          emailId: await mail.record(pluginName, checked, "off"),
          sent: 0,
          failed: 0,
        };
      }
      const reserved = await mail.reserve(pluginName, checked, {
        workspace: PLUGIN_EMAIL_CAP.workspace,
        install: PLUGIN_EMAIL_CAP.install(env),
      });
      if (reserved.outcome !== "send") {
        return { outcome: reserved.outcome, emailId: reserved.emailId, sent: 0, failed: 0 };
      }
      const origin = (await deps.originFor?.(checked.workspaceId)) ?? null;
      const base = origin ?? workspaceBaseUrl(env, reserved.workspaceSlug);
      const button = checked.button && {
        label: checked.button.label,
        href: isPath(checked.button.href)
          ? `${base ?? ""}${checked.button.href}`
          : checked.button.href,
      };
      // Names come from people: one short line that can't carry a link.
      const workspace = clipName(reserved.workspaceName) || "a workspace";
      const footer =
        checked.audience === "owners"
          ? `You're getting this as an owner of ${workspace} on Backcast.`
          : `You're getting this as a member of ${workspace} on Backcast.`;
      const failed: string[] = [];
      // One message per person, so nobody sees who else it went to.
      for (const r of reserved.recipients) {
        try {
          await deps.send(
            noticeEmail({
              to: r.email,
              subject: checked.subject,
              paragraphs: checked.paragraphs,
              ...(button ? { button } : {}),
              footer,
            }),
          );
        } catch (error) {
          deps.onError?.(error);
          failed.push(r.userId);
        }
      }
      const everyone = failed.length === reserved.recipients.length;
      await mail.finish(reserved.emailId, failed, everyone);
      return {
        outcome: everyone ? "failed" : "sent",
        emailId: reserved.emailId,
        sent: reserved.recipients.length - failed.length,
        failed: failed.length,
      };
    },
    async sent(workspaceId, since) {
      return store().list(pluginName, workspaceId, since);
    },
  };
}
