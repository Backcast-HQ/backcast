// The only surface plugins reach the core through (ADR 0003). A plugin is a plain object: the core
// reads it, and nothing in the core imports a concrete plugin. The list comes from
// `@backcast/plugins`, which is empty in the core and which a host replaces with its own package.
import type { AuthConfig } from "@backcast/auth";
import type {
  AuditServices,
  BusinessType,
  DeleteWorkspaceOptions,
  DeleteWorkspaceResult,
  MasterKeyring,
  MembershipRole,
  OperateAsRequest,
  OperateAsStaff,
  OperateAsWriteCheck,
  PluginEmail,
  PluginEmailAttachment,
  PluginEmailOutcome,
  PluginEmailReceipt,
  PluginEmailRecord,
  PluginEmailTo,
  PluginShareLink,
  PluginShareLinkRequest,
  ProposalOutcome,
  PublishedReportSummary,
  RateLimiter,
  RateLimitSpec,
  SsoServices,
  TemplateReport,
  TemplateReportServices,
} from "@backcast/db";
import type {
  BrandAnswer,
  BrandFailure,
  BrandGoals,
  BrandsGoalsQuery,
  BrandsQuery,
  PortfolioBrand,
  PortfolioQuery,
} from "@backcast/semantic";

export type { OperateAsRequest, OperateAsStaff, OperateAsWriteCheck, ProposalOutcome };
export type { TemplateReport };
export type { SsoRegistration, SsoServiceProvider, SsoServices } from "@backcast/db";
export type {
  AuditAction,
  AuditActor,
  AuditEvent,
  AuditFilter,
  AuditPage,
  AuditServices,
  AuditTarget,
} from "@backcast/db";
export type { DeleteWorkspaceOptions, DeleteWorkspaceResult };
export type {
  PluginEmail,
  PluginEmailAttachment,
  PluginEmailOutcome,
  PluginEmailReceipt,
  PluginEmailRecord,
  PluginEmailTo,
};
export type { PluginShareLink, PluginShareLinkRequest, PublishedReportSummary };

/**
 * The workspace's published reports (ADR 0059), for a plugin that sends them to people: read as
 * someone outside the team reads them, whoever made the report.
 */
export interface PublishedReportServices {
  /**
   * The saved reports with a published version, on brands that aren't archived, by brand then name;
   * one brand's with `brandId`. Offered in the web app and the worker. Rejects for a workspaceId
   * that isn't an id; an unknown workspace or brand has none.
   */
  published(workspaceId: string, brandId?: string): Promise<readonly PublishedReportSummary[]>;
  /**
   * Runs a report's latest published version and returns what it shows, as plain data: as a share
   * link's reader sees it, with shared targets only. Every page, or one with `tab`. `range` picks
   * other days, as a reader would. It reads for the workspace, not a person: check that whoever sees
   * the answer may see the brand (ADR 0060). Offered in the web app and the worker, each of which runs two at a
   * time while the rest wait.
   * Rejects for a report with no published version, on an archived brand or in another workspace,
   * a tab it doesn't have, and a range when the report's dates are locked. A module whose numbers
   * can't be read says why in `message`, and the others still come.
   */
  run(request: PublishedReportRunRequest): Promise<PublishedReportRun>;
}

/** A range a report's date control takes: a preset, or two days (YYYY-MM-DD), both counted. */
export type PublishedReportRange =
  | "last_7_days"
  | "last_28_days"
  | "last_30_days"
  | "last_90_days"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "last_quarter"
  | "year_to_date"
  | "last_12_months"
  | { from: string; to: string };

export interface PublishedReportRunRequest {
  workspaceId: string;
  reportId: string;
  /** One page's id, from `published`. Without it, every page. */
  tab?: string;
  /** Other days than the report's own, when its date control can be changed. */
  range?: PublishedReportRange;
}

/** Days, YYYY-MM-DD, both counted, in the brand's reporting time zone. */
export interface PublishedReportDays {
  from: string;
  to: string;
}

export interface ReportSummaryRequest {
  workspaceId: string;
  brandId: string;
  /**
   * What `reports.run` returned for a report of this brand. Modules may be left out of it; anything
   * changed in it shows as untraced.
   */
  data: PublishedReportRun;
  /** What to stress, and the tone or language to use: up to 2,000 characters. */
  instructions?: string;
  /** 20 to 500, 150 unless given. The model is asked to keep to it. */
  maxWords?: number;
}

/** A number in a summary's text that isn't in the report, and where. */
export interface UntracedNumber {
  text: string;
  start: number;
  end: number;
}

/**
 * What came of a summary. "off": the workspace hasn't set up AI, or its provider has no key.
 * "limited": the plugin's rate or the workspace's monthly token limit was reached, or this process
 * is writing its two at a time with ten more waiting ("busy": ask again shortly). "failed": the
 * provider failed, gave nothing, or the numbers couldn't be checked; `message` is safe to show.
 */
export type ReportSummary =
  | {
      outcome: "written";
      /** Always: a person must read and approve it before it's sent or published. */
      draft: true;
      /** Plain text, paragraphs apart by a blank line. */
      text: string;
      /** Its numbers that aren't in the report. Show them to whoever approves it. */
      untraced: UntracedNumber[];
      /** How many numbers were checked. */
      numbers: number;
      /** The report's values, or its published version, changed since `data` was read. */
      stale: boolean;
      /** The version of the core's prompt. */
      prompt: string;
      model: string;
      tokens: { input: number; output: number };
    }
  | { outcome: "off" }
  | { outcome: "limited"; reason: "rate" | "monthly_tokens" | "busy" }
  | {
      outcome: "failed";
      message: string;
      model: string;
      tokens: { input: number; output: number };
    };

/** AI text for a plugin (ADR 0059), with the workspace's own model, key and limits. */
export interface AiServices {
  /**
   * Writes a short summary of a published report's values, and checks every number in it against a
   * fresh run of the report. **It's always a draft.** The core sends it nowhere: show it, with its
   * `untraced` numbers, to a person who approves it first. Counted in the workspace's AI usage as
   * the plugin's, 30 in ten minutes. Like the run it's written from, it acts for the workspace: check
   * that whoever sees it may see the brand (ADR 0060). Rejects for data that isn't a run of a published report of
   * that brand, in a workspace scheduled for deletion and in an operate-as session.
   */
  summarize(request: ReportSummaryRequest): Promise<ReportSummary>;
}

/**
 * What `GET /api/signed-in` answers a host's own pages with (ADR 0064): who a request's cookies sign
 * in, or `null`. Which workspaces they're in, and as what, isn't here: check it.
 */
export interface HostSignIn {
  user: { id: string; email: string; name: string | null };
  /** The one workspace this sign-in opens. Null for a full sign-in, which opens all of theirs. */
  onlyWorkspace: { id: string; slug: string } | null;
  /** The workspace whose identity provider they came through, or null. */
  sso: { id: string; slug: string } | null;
}

/** A published report's values. Names and text in it come from people and platforms. */
export interface PublishedReportRun {
  workspaceId: string;
  reportId: string;
  /** The published version's name and number. */
  name: string;
  version: number;
  brand: { id: string; name: string; currency: string; timeZone: string };
  /** What the run was asked for. */
  asked: { tab?: string; range?: PublishedReportRange };
  range: PublishedReportDays;
  /** The days compared with, when the first page's modules share one comparison. */
  compare?: PublishedReportDays;
  /**
   * The share page's parameters for the same days (`c=...`), or "" for the report's own: add it
   * after `?` on the link, or after `?print=1&`.
   */
  query: string;
  tabs: PublishedReportTab[];
}

export interface PublishedReportTab {
  id: string;
  name: string;
  modules: PublishedReportModule[];
}

export interface PublishedReportModule {
  id: string;
  /** "unavailable" for one this release can't read. */
  type: "kpis" | "scorecard" | "chart" | "table" | "targets" | "text" | "unavailable";
  /** Its title, or the one the page gives it. */
  title: string;
  subtitle?: string;
  /** A text module's words. */
  text?: string;
  /** Why there are no values, in words the page shows. */
  message?: string;
  /** What to know about the values: sources that haven't synced, a metric with no source. */
  notices: string[];
  metrics: PublishedReportMetric[];
  /** The module's own days, and those it's compared with. */
  range?: PublishedReportDays;
  compare?: PublishedReportDays;
  /** What `label` in each row is a value of, by name ("Campaign"). */
  breakdown?: string;
  /** What it shows, in its order: one row for key numbers, else one per period or value. */
  rows: PublishedReportRow[];
  /** How many more rows there are, past the module's own limit or 200. */
  more: number;
  /** A table's totals. */
  total?: PublishedReportRow;
  /** A table with a column per period: each row's value in each. */
  cells?: PublishedReportRow[];
  /** A targets module's shared targets. */
  targets?: PublishedReportTarget[];
}

export interface PublishedReportMetric {
  key: string;
  label: string;
  /** How its values read: a "percent" is a ratio (0.125 is 12.5%). */
  unit: "currency" | "count" | "percent" | "ratio" | "seconds";
  /** The platform's own estimate. */
  approximate?: true;
}

export interface PublishedReportRow {
  /** The breakdown's value, by name; null for a period or a total. */
  label: string | null;
  from: string;
  to: string;
  /** By metric key: an exact decimal, or null for no data, which is never zero. */
  values: Record<string, string | null>;
  /** The compared days' values. */
  previous?: Record<string, string | null>;
  /**
   * The change from `previous`, as a ratio ("0.125" is up 12.5%); null when it can't be worked
   * out, and absent when part of either period has been removed by the data retention setting.
   */
  change?: Record<string, string | null>;
}

export interface PublishedReportTarget {
  engagement: string;
  metric: string;
  /** In words: "Reach $25,000 revenue each month". */
  target: string;
  value: string | null;
  actual: string | null;
  /** How it's going, or null when it can't be judged. */
  status: string | null;
  /** In words, with the numbers behind it. */
  progress: string | null;
}

/**
 * Share links (ADR 0020, 0059) a plugin makes: the same links owners and admins make, listed on the
 * report's page with the plugin's name, where an owner or admin can copy or revoke one. Offered in
 * the web app and the worker; needs DATABASE_SYSTEM_URL, BACKCAST_BASE_URL and the master key.
 */
export interface ShareLinkServices {
  /**
   * Makes a link to a report's latest published version, for anyone who has it. It doesn't end
   * when a member leaves, so give it an `expiresAt` or revoke it when it's no longer needed.
   * Rejects for a report with no published version, on an archived brand or in another workspace,
   * in a workspace that's read only or scheduled for deletion, and in an operate-as session.
   * Making and revoking one are in the workspace's audit log, where it keeps one (ADR 0061).
   */
  create(link: PluginShareLinkRequest): Promise<PluginShareLink>;
  /**
   * Revokes a link this plugin made, at once. True when it stopped one; false when it had already
   * been revoked or isn't this plugin's. Works in a read-only workspace; rejects in an operate-as
   * session.
   */
  revoke(linkId: string): Promise<boolean>;
}

export type {
  BrandAnswer,
  BrandDays,
  BrandFailure,
  BrandGoals,
  BrandMetric,
  BrandRatioParts,
  BrandsGoalsQuery,
  BrandsQuery,
  BrandsScope,
  BrandTarget,
  MetricSource,
  MissingRate,
  PortfolioBrand,
  PortfolioFailure,
  PortfolioProblem,
  PortfolioQuery,
  PortfolioTarget,
  PortfolioTile,
  PortfolioUnit,
} from "@backcast/semantic";

/**
 * Numbers for many brands at once, side by side (ADR 0062), in the web app and the worker. The
 * core never totals across brands or picks a source: it says what may be totaled and gives a
 * ratio's parts. Everything is read as the member named: a brand they can't see is left out
 * without a word, and a user who isn't a member gets none. A client (ADR 0060) gets their own brands
 * and shared targets, whatever `reader` says.
 */
export interface QueryServices {
  /**
   * One answer per brand, in the order asked, each on its own reporting days and through its own
   * last complete day. Every metric names its one source (`spend@meta-ads`) or is a custom metric.
   * `currency` converts each amount at its day's rate; a day with no rate makes the value null,
   * with a `missing_fx_rate` warning. A brand that can't be answered is an `ok: false` answer and
   * the others still come. Rejects a request that's wrong for every brand (an unknown metric, one
   * with no source, bad days, more than 200 brands).
   */
  run(query: BrandsQuery): Promise<(BrandAnswer | BrandFailure)[]>;
  /**
   * A row per brand the member can see, by name: the headline numbers its Overview leads with,
   * from the sources the Overview reads, and its running targets with their pace. The values are
   * the brand page's for the same days. The same as `portfolioRows` in `@backcast/semantic`, with
   * each brand read in its own transaction. Never add tiles from different sources (ADR 0042). A
   * number missing for want of an exchange rate is named in its row's `problems`. A brand that
   * can't be read rejects the call, unless `onFailed` is given: then it's left out, and told there.
   */
  portfolio(query: PortfolioQuery & { workspaceId: string }): Promise<PortfolioBrand[]>;
}

/** Many brands' targets at once (ADR 0062), read as `QueryServices` reads. */
export interface GoalServices {
  /**
   * Each brand's targets on the engagements running in `range`, with their pace, as the brand's
   * own page shows them. Shared targets only, unless `reader` is `internal`: ask for those only
   * for the brand's own team.
   */
  progress(query: BrandsGoalsQuery): Promise<(BrandGoals | BrandFailure)[]>;
}

/**
 * Email through the core's own email setup (ADR 0039, "Amended at build: email from plugins"), in
 * the web app and the worker. For members the plugin names who it's for, never an address. Both need
 * DATABASE_SYSTEM_URL, and email outside a workspace the master key too.
 */
export interface MailServices {
  /**
   * Sends one email, in the core's usual layout, to the workspace's owners, its members (the team,
   * never its clients: ADR 0060), or one person in it (`{ userId }`, a client included), each
   * getting a copy of their own with a line saying why it came.
   * Each kind has hourly limits of its own, per workspace and for the install, counted in
   * recipients (PLUGIN_EMAIL_CAP). Resolves to what happened ("sent", "failed", "limited", "off",
   * "not_needed"), and every send is recorded, whatever its outcome. Rejects for a request that
   * fails its checks (nothing recorded), an unknown workspace, or without DATABASE_SYSTEM_URL.
   *
   * `{ emails }` sends to 1 to 20 addresses outside the workspace instead (ADR 0059), which may
   * wear a brand (`brandId`), a sender's name (`fromName`), a `replyTo` and one PDF. Every copy has
   * an unsubscribe link of its own; an address that used it is left out of this kind from then on
   * ("not_needed" when that's everyone). Outside recipients are counted over all plugins and
   * kinds: 100 an hour per workspace, 10 a day to one address, and the install's hourly limit.
   * Rejects in a workspace that's read only or scheduled for deletion, and in an operate-as
   * session. The core keeps no address, only a keyed hash.
   */
  send(email: PluginEmail): Promise<PluginEmailReceipt>;
  /** The plugin's own sends in a workspace, newest first, since `since` if given (up to 500). */
  sent(workspaceId: string, since?: Date): Promise<PluginEmailRecord[]>;
}

/**
 * Deleting a workspace for a host (ADR 0039), with no signed-in session: for the host's own
 * processes (a closed account, a lapsed trial), never wired to a customer's request. The same as
 * `deleteWorkspace` and `cancelWorkspaceDeletion` from `@backcast/db`, run as backcast_system in a
 * transaction of their own.
 */
export interface WorkspaceDeletionServices {
  /**
   * Schedules the workspace's deletion: by default 7 days out, as an owner's request is, with the
   * workspace locked and its owners emailed; `after` sets another time; `immediately` purges as
   * soon as the worker next looks and makes its stored credentials unreadable at once. Only ever
   * moves a scheduled deletion earlier. "gone" for a workspace already deleted, "missing" for an
   * id that never was one. Rejects without DATABASE_SYSTEM_URL.
   */
  deleteWorkspace(
    workspaceId: string,
    options?: DeleteWorkspaceOptions,
  ): Promise<DeleteWorkspaceResult>;
  /** Cancels a scheduled deletion before its purge starts. True when it canceled one. */
  cancelWorkspaceDeletion(workspaceId: string): Promise<boolean>;
}

/**
 * A brand's theme, derived from its accent color (ADR 0029), so a plugin renders the same colors
 * the core does without importing a core package. `brandTheme(accent)` gives the light and dark
 * tokens, or null for no theme (anything not six-digit hex, and Spruce, Contour's own);
 * `themeCss` turns a theme into custom properties; `tileColors` gives a brand's letter tile;
 * `THEME_TOKENS` lists the tokens a theme sets.
 */
export { brandTheme, themeCss, tileColors, THEME_TOKENS } from "@backcast/branding";
export type { BrandTheme, ThemeToken, ThemeTokens, Tile } from "@backcast/branding";

/**
 * A session as a member, started or ended (ADR 0030): what the core tells the host's
 * `onOperateAs`. `endedAt` is null at the start.
 */
export interface OperateAsEvent {
  sessionId: string;
  workspaceId: string;
  userId: string;
  staff: OperateAsStaff;
  reason: string;
  write: boolean;
  startedAt: Date;
  expiresAt: Date;
  endedAt: Date | null;
}

/** A session the core started: the one-use link to hand to the staff member. */
export interface OperateAsLink {
  sessionId: string;
  /**
   * The sign-in link, on the workspace's host. It works once, within two minutes
   * (`linkExpiresAt`). Treat it as a password: never log it, and hand it only to the staff member.
   */
  url: string;
  linkExpiresAt: Date;
  /** When the session ends, whether or not the link is opened. It's never renewed. */
  expiresAt: Date;
}

/** The session a web request runs in, as `sessions.current` gives it. */
export interface OperateAsCurrent {
  sessionId: string;
  workspaceId: string;
  userId: string;
  staff: OperateAsStaff;
  write: boolean;
  expiresAt: Date;
}

/**
 * Sessions as a member (ADR 0030), for a host's support staff, or an admin helping a colleague.
 * Bound to the plugin they're given to.
 */
export interface OperateAsServices {
  /**
   * Starts a session as `userId` in `workspaceId` and returns its one-use link. Read only unless
   * `write` is true; even then members and roles, API keys, connection credentials, share links,
   * billing, deleting anything and the person's own settings are refused. `ttlMinutes` is 1 to
   * 30, default 30. Rejects with an error a person can read when the request fails its checks or
   * the user isn't a member of the workspace. With `onOperateAs` set, it's told of the start
   * before the link is returned; if it fails, the session is ended and this rejects. Works in the
   * web app and the worker alike: the link's host comes from the install's settings, not a request.
   */
  operateAs(request: OperateAsRequest): Promise<OperateAsLink>;
  /**
   * Ends a session this plugin started, opened or not. True when it ended one; false when it had
   * already ended or isn't this plugin's.
   */
  endOperateAs(sessionId: string): Promise<boolean>;
  /**
   * The session the web request being handled runs in, or null: outside a session, outside a
   * request, and in the worker. Any session, not only this plugin's. For the host's own pages and
   * routes served by the web app: a session must never reach billing or the host's own settings,
   * so refuse them when this isn't null. The core already hides the host's links in a session.
   */
  current(): Promise<OperateAsCurrent | null>;
}

/**
 * What a support action did. "sent": the email went. "limited": an hourly email limit was reached,
 * so nothing was sent or changed. "failed": sending failed, or anything unexpected did (the
 * database, a setting); the call never rejects in the web app, and logs only the error's class.
 * "not_needed": there was nothing to
 * send: no account by that id waiting to confirm its address, or no open invitation by that id in
 * that workspace. "off": the install doesn't send that email (email isn't set up, or, for
 * verification, sign-up doesn't confirm addresses).
 */
export type SupportOutcome = "sent" | "limited" | "failed" | "not_needed" | "off";

/**
 * What resending an invitation did, and the invitation to name next time: a resend replaces the
 * invitation with a new one, so once it's replaced (always on "sent"; on "failed" when sending
 * failed after) `invitationId` is the new id; otherwise it's the id given. Null with "not_needed":
 * no open invitation by that id.
 */
export interface InvitationResend {
  outcome: SupportOutcome;
  invitationId: string | null;
}

/**
 * Support actions for a host's staff: emails the app itself sends, sent again on request. They run
 * with no signed-in session and are offered only to plugins: nothing in a customer's request
 * reaches them. Each sends exactly the email the app would, within the same hourly limits.
 */
export interface SupportServices {
  /**
   * Mails a fresh link to confirm the address of an account that hasn't yet, as signing in would.
   * Counts toward the verification limits per address and for the install. Earlier links keep
   * working until they expire.
   */
  resendVerification(userId: string): Promise<SupportOutcome>;
  /**
   * Mails an open invitation again, as inviting would: it's replaced by a new invitation (a new
   * id, returned as `invitationId`) for the same address, role and inviter, with a new link valid
   * for the full invitation period, and the earlier link stops working, even if this send then
   * fails. Works for an expired invitation that wasn't revoked; "not_needed" once the address has
   * joined. Each resend counts toward the invitation email limits for the workspace and the
   * install; when one is reached, the invitation is left as it was.
   */
  resendInvitation(workspaceId: string, invitationId: string): Promise<InvitationResend>;
}

/** A host's answer on a workspace address: allowed, or refused with a reason to show people. */
export type SlugVerdict = { ok: true } | { ok: false; reason: string };

/** The workspace a host service is asked about. */
export interface HostWorkspace {
  id: string;
  slug: string;
}

/** The icons a host's link can show, one of a fixed set the core draws in its own style. */
export const HOST_LINK_ICONS = [
  "account",
  "billing",
  "plan",
  "help",
  "support",
  "docs",
  "settings",
  "chart",
  "mail",
  "external",
] as const;

/** One of `HOST_LINK_ICONS`. */
export type HostLinkIcon = (typeof HOST_LINK_ICONS)[number];

/**
 * A link a host adds to a page: a path on the current host (`/billing`) or an absolute http or
 * https URL. Any other link (`javascript:`, `//elsewhere`) is dropped, not shown.
 */
export interface HostLink {
  label: string;
  href: string;
  /**
   * The icon shown before the label, in `workspaceLinks` only; elsewhere (a refused brand's
   * action, a read-only workspace's action) it's ignored. A name not in `HOST_LINK_ICONS` is
   * ignored too, and the link shows with the menu's usual icon.
   */
  icon?: HostLinkIcon;
}

/** Where someone was when they chose Send feedback. Never a query string, a value or a name. */
export interface FeedbackContext {
  /** The page's path inside the workspace, such as `/b/<brand id>/reports`; `/` for its first page. */
  page: string;
  brandId?: string;
  reportId?: string;
  /** The running release, `0.24.0`, or `dev`. */
  appVersion: string;
}

/** How long the `feedback` service has to answer. */
export const FEEDBACK_TIMEOUT_MS = 2000;

/** A host's answer on adding a brand: allowed, or refused with a reason and, if any, a way on. */
export type BrandAllowance = { ok: true } | { ok: false; reason: string; action?: HostLink };

/**
 * What a host lets members do in a workspace: everything, or read only, with a message saying why
 * and, if any, a way on.
 */
export type WorkspaceAccess =
  { mode: "full" } | { mode: "read_only"; message: string; action?: HostLink };

/** The brand a report template is asked for: a host can offer templates that suit its type. */
export interface HostTemplateBrand {
  id: string;
  businessType: BusinessType;
}

/**
 * A report template a host offers beside the workspace's own (ADR 0019, "Amendment: host
 * templates"). The core checks each one as it checks a saved template, and leaves out any that
 * fail: see `reportTemplates`.
 */
export interface HostTemplate {
  /** The host's id: 1 to 64 of a-z, 0-9, - and _. Unique in one answer. */
  id: string;
  /** A whole number from 1 to 2147483647; a new version replaces the last. */
  version: number;
  /** The section it's listed under in the pickers, such as an agency's library name. */
  library: string;
  /** A whole report, or a page (a definition with exactly one tab) to add as a tab. */
  kind: "report" | "tab";
  name: string;
  /** What it's for, shown under its name. */
  purpose?: string;
  /** A report definition (packages/reporting), as JSON. */
  definition: unknown;
  /** Whether a report made from it keeps to it. Only a `report` may be locked. */
  locked: boolean;
}

/** Whose domain a host is, as `customHost` answers. */
export interface HostCustomHost {
  workspaceId: string;
  /** The domain's own origin, such as "https://reports.agency.example": https, and that host. */
  origin: string;
}

/** The identity provider an address signs in through, as `sso.providerFor` answers. */
export interface HostSsoProvider {
  /** As `core.sso.register` returned it. */
  providerId: string;
  workspaceId: string;
}

/** The brand a share link shows, as `frame` is asked about it. */
export interface HostFrameBrand {
  id: string;
  name: string;
}

/**
 * The frame a host puts around what people outside the team see (ADR 0063). Names and footers are
 * plain text: markup in them shows as typed.
 */
export interface HostFrame {
  /**
   * The logo: an https URL of a PNG, JPEG or WebP, or the same as a base64 `data:` URL, at most
   * 512 KB and 32 to 4096 pixels a side, not animated. The core fetches it and serves it from its
   * own address, so readers' browsers never reach yours. One it can't use leaves the name.
   */
  logoUrl?: string;
  /** Whose page it is, at most 80 characters. */
  name?: string;
  /** A line at the foot of the page, at most 300 characters. */
  footer?: string | null;
  /** `false` takes "Powered by Backcast" off. Anything else keeps it. */
  poweredBy: boolean;
}

/**
 * Services a host supplies in place of the core's defaults. Every one is optional: with none set,
 * the core behaves as a self-hosted install. Each may be set by one plugin only.
 */
export interface HostServices {
  /**
   * The keyring that wraps workspace data keys (ADR 0006), in place of the one read from
   * BACKCAST_MASTER_KEY. The web app calls it when the vault is first needed, and again after it
   * fails; the worker calls it at startup. It must settle within KEYRING_TIMEOUT_MS, or the
   * attempt fails and a keyring it makes later is dropped: bound your own client's startup, or
   * close what a late attempt opened.
   */
  masterKeyring?: () => MasterKeyring | Promise<MasterKeyring>;
  /**
   * Who may create an account, in place of "the first person, then only invited addresses". With
   * a custom allowSignUp, set allowSocialSignUp too, or Google and Microsoft sign-up make no
   * accounts (see AuthConfig). It's asked only about an address that has been proven, so its
   * `emailVerified` is always true.
   */
  auth?: {
    allowSignUp?: AuthConfig["allowSignUp"];
    allowSocialSignUp?: AuthConfig["allowSocialSignUp"];
  };
  /**
   * Which workspace addresses (slugs) may be taken, on top of the core's own rules: the core has
   * already checked the slug's shape and, with workspace subdomains, kept the shared host's label.
   * Called when someone makes a workspace; slugs can't be changed after. The demo workspace
   * (`demo`, loaded with BACKCAST_DEMO) isn't checked. A thrown error refuses the
   * slug and fails the request, so a policy that can't decide never lets one through.
   */
  slugPolicy?: (slug: string) => SlugVerdict | Promise<SlugVerdict>;
  /**
   * Whether the workspace may add a brand, given how many active (not archived) brands it has.
   * Asked before a brand is added, inside the transaction that adds it, which holds a lock on the
   * workspace: a second add in the same workspace waits for the answer, so two adds at once can't
   * both pass a limit. Answer quickly. A refusal's reason is shown on the form, with its action as
   * a link. A thrown error refuses the brand and fails the request.
   */
  brandAllowance?: (
    workspace: HostWorkspace,
    activeBrands: number,
  ) => BrandAllowance | Promise<BrandAllowance>;
  /**
   * Links the host adds to the workspace's menu, below the core's settings pages, for a member
   * with this role. Asked on each page view, but never for a client (ADR 0060), whose menu has no
   * host links. A link that isn't a path or an http(s) URL is dropped; a thrown error is logged and
   * shows no links.
   */
  workspaceLinks?: (
    workspace: HostWorkspace,
    role: MembershipRole,
  ) => readonly HostLink[] | Promise<readonly HostLink[]>;
  /**
   * The host's own page for feedback, for the menu's Send feedback: a path on the current host or an
   * http(s) URL. Asked when someone chooses it, not on each page, and opened in a new tab. Without the
   * service that link goes to a public issue on GitHub, with nothing filled in. Never asked for a
   * client, in an operate-as session or on a custom domain, where the menu has no such link. The page
   * is as the browser said: check the ids before showing anything by them. A thrown error, no answer
   * within `FEEDBACK_TIMEOUT_MS` or an unsafe link says it can't be sent right now.
   */
  feedback?: (
    workspace: HostWorkspace,
    member: { userId: string; role: MembershipRole },
    context: FeedbackContext,
  ) => { href: string } | Promise<{ href: string }>;
  /**
   * Whether members may change anything in the workspace. Read only: pages and the read API work,
   * every change (server actions, API writes, a sync someone starts) is refused with the message,
   * the workspace's pages show it as a banner, and the worker queues no scheduled syncs for it.
   * Members can still leave. The web app asks once per request; the worker on each dispatch.
   * A thrown error is logged and counts as full access, so an outage never locks anyone out.
   */
  workspaceAccess?: (workspace: HostWorkspace) => WorkspaceAccess | Promise<WorkspaceAccess>;
  /**
   * Report templates the host offers for a brand, listed after the workspace's own under each
   * one's `library`. Asked when New report or Add tab is shown, and again when a report is made
   * from one, so the definition copied is the host's current one. Each is checked as a saved
   * template is; one that fails (a locked page among them: only a report may be locked) and a
   * second with the same id are left out and logged. A locked report is offered, marked locked,
   * and reports made from it keep to it. It fails open: a thrown error, or no answer within
   * REPORT_TEMPLATES_TIMEOUT_MS, is logged and the pickers show the core's choices alone.
   */
  reportTemplates?: (
    workspace: HostWorkspace,
    brand: HostTemplateBrand,
  ) => readonly HostTemplate[] | Promise<readonly HostTemplate[]>;
  /**
   * Where the sign-in limits count attempts (sign-in and sign-up per address, failed sign-ins per
   * account, verification emails), in place of the core's table in Postgres. Called once per
   * limit, on its first attempt, with the limit's scope, allowance and window; keep each scope's
   * counts apart. Keys arrive already hashed with the install's secret. Every web process must
   * share the counts, or each gets its own allowance. A thrown error or rejection refuses the
   * sign-in or sign-up, and sends no verification email. The host's limiter is wholly responsible
   * for enforcing these limits: the core doesn't count as well, so one that allows every attempt
   * turns the sign-in limits off.
   */
  rateLimiter?: (spec: RateLimitSpec) => RateLimiter;
  /**
   * How many syncs and backfills the workspace may run at once, in place of
   * SYNC_CONCURRENCY_DEFAULT (2): a whole number from 1. Over SYNC_CONCURRENCY_MAX (10) counts as
   * 10. The worker asks once per workspace each time it dispatches scheduled syncs, and queues up
   * to that many of its connections; the web app asks when someone starts a sync or a backfill. The
   * number goes with each sync as it's queued, so a change applies to the next ones queued. It's a
   * limit, not a promise: a worker has four slots, and a number over 2 is also cut to three for
   * each worker running, so one workspace never takes every slot (ADR 0008). A throw, a rejection,
   * any other answer, or none within SYNC_CONCURRENCY_TIMEOUT_MS is logged and counts as 2, so
   * syncs go on.
   */
  syncConcurrency?: (workspace: HostWorkspace) => number | Promise<number>;
  /**
   * Told when a session as a member starts and when it ends (ADR 0030), so the host can show the
   * workspace's owners an activity entry. At the start (`endedAt` null) it's asked after the core
   * records the session and before `sessions.operateAs` returns the link: a throw, a rejection or
   * no answer within OPERATE_AS_HOOK_TIMEOUT_MS ends the session, and `operateAs` rejects. At the
   * end it's told once, when the session is ended or found expired (by the worker, within about a
   * minute); a failure then is logged and not retried. The core keeps its own record either way.
   */
  onOperateAs?: (event: OperateAsEvent) => void | Promise<void>;
  /**
   * Whether a session that can make changes (`write: true`) may start: say false to refuse it, for
   * instance when the workspace's owners have turned changes by support off. Asked by
   * `sessions.operateAs` after the core records the session and before `onOperateAs` and the
   * link, so if the host withdraws its permission once this has said yes, ending the workspace's
   * running sessions that can make changes finds this one. Anything but true, a throw, a rejection
   * or no answer within OPERATE_AS_HOOK_TIMEOUT_MS ends the session, and `operateAs` rejects.
   * Never asked for a read-only session.
   */
  allowOperateAsWrite?: (check: OperateAsWriteCheck) => boolean | Promise<boolean>;
  /**
   * Whether the workspace keeps an audit log (ADR 0061): who invited, removed, connected, published
   * or shared what, and sign-ins, each written in the same transaction as the change. Unset, no
   * workspace does. Asked before the change's transaction, never inside one, in the web app and the
   * worker, and kept for a minute per workspace in each process. It fails toward keeping the log: a
   * throw, a rejection, an answer that isn't true or false, or none within AUDIT_LOG_TIMEOUT_MS is
   * logged, and the last answer this process had stands in, or yes with none. The change itself
   * always goes ahead. Read and prune the log with `CoreServices.audit`: the core shows it nowhere
   * and never prunes it.
   */
  auditLog?: (workspace: HostWorkspace) => boolean | Promise<boolean>;
  /**
   * Whether the workspace may hold people to some of its brands and give the client role (ADR
   * 0060): say true and the invite form and the members page offer both. Asked when either is
   * shown to someone who may invite, and again when one is saved. Anything but true, a throw, a
   * rejection or no answer within MEMBER_SCOPES_TIMEOUT_MS: they aren't offered, new ones are
   * refused, and the pages look as they do without a plugin.
   *
   * It decides only what can be newly set. Brand scopes and clients that exist hold whatever it
   * answers, enforced by the database, and an owner can always narrow, widen or remove them.
   */
  memberScopes?: (workspace: HostWorkspace) => boolean | Promise<boolean>;
  /**
   * The frame around what people outside the team see (ADR 0063): share links, and the app as a
   * client (ADR 0060) sees it. Members see Backcast's. `brand` is the brand a share link shows, and
   * absent for a client, who may have several. Asked as each page is drawn, so answer quickly.
   *
   * `null`, a throw, a rejection, an answer that isn't an object, or none within FRAME_TIMEOUT_MS
   * gives the core's own frame. It's presentation only: it decides nothing about who sees what.
   */
  frame?: (
    workspace: HostWorkspace,
    brand?: HostFrameBrand,
  ) => HostFrame | null | Promise<HostFrame | null>;
  /**
   * Which workspace a custom domain serves, or null for a host you don't know (ADR 0063). Asked for
   * a request on any DNS name outside the install's own hosts, by its Host header, lowercase and
   * with no port, and kept for a minute in each process, null too. On a domain that matches, only
   * that workspace is served: its share links, and its pages to someone signed in to it there.
   *
   * Answer only domains whose owner has shown it's theirs, and stop as soon as one isn't: sessions
   * on it end with the next answer. It fails closed. A throw, a rejection, an answer that isn't a
   * workspace and an origin on the host asked about, or none within CUSTOM_HOST_TIMEOUT_MS refuses
   * the request with a 503, unless an answer from the last few minutes can stand in.
   */
  customHost?: (host: string) => HostCustomHost | null | Promise<HostCustomHost | null>;
  /**
   * The origin of a workspace's custom domain, or null: the other way round from `customHost`, for
   * links made where no request is on the domain, such as an emailed alert. Used only when
   * `customHost` agrees that it's this workspace's. Null, a failure or no answer within
   * CUSTOM_HOST_TIMEOUT_MS leaves links on the workspace's usual address.
   */
  customOrigin?: (workspace: HostWorkspace) => string | null | Promise<string | null>;
  /**
   * Sign-in through workspaces' SAML identity providers (ADR 0064), which `core.sso` registers. With
   * it, signing in asks for an email address first, and `providerFor` says which provider that
   * address goes to, or null for a password.
   *
   * Go by the address's domain alone, never by whether it has an account: the answer shows. A
   * provider that isn't registered for that domain, null, a failure or no answer within
   * SSO_TIMEOUT_MS leads to the password, which always works too. A provider only ever signs someone
   * in to its own workspace.
   */
  sso?: {
    providerFor: (email: string) => HostSsoProvider | null | Promise<HostSsoProvider | null>;
  };
  /**
   * Whether a workspace's members must come through its identity provider (ADR 0064). Asked on every
   * request that opens the workspace, so it holds for people already signed in, and kept for a minute
   * per workspace in each process. Anyone who hasn't is sent to the provider. Owners may always use a
   * password, so a broken provider can't lock everyone out. API and MCP keys go on working.
   *
   * When it throws, takes longer than SSO_TIMEOUT_MS or answers anything but true or false, its last
   * answer stands in for five minutes; after that it counts as true for a workspace with a provider
   * and false for one without. True for a workspace with no provider lets in its owners alone.
   */
  requireSso?: (workspace: HostWorkspace) => boolean | Promise<boolean>;
}

export type HostServiceName = keyof HostServices;

/**
 * What the core offers a plugin when it starts (ADR 0019, "Amendment: host templates", seam 3).
 * Everything in it is bound to that plugin: what it changes or revokes is only what the plugin
 * made. Reading published reports (ADR 0059) is the one part that reaches what people made, and
 * then only what a share link would show.
 */
export interface CoreServices {
  /**
   * The reports made from the plugin's report templates (`reportTemplates`), in one workspace at a
   * time. `listFromTemplate` lists them; `proposeDraft` offers a template's new version to one.
   * A proposal answers "detached" for a report that isn't from that template (or was detached),
   * "skipped" for a version no newer than the report's (so a run can be retried), "proposed" or
   * "published". `publish: true` is for a locked report only, and never makes a first publish.
   * A definition that fails the report builder's checks is refused with an error.
   *
   * `published` lists the workspace's published reports, whoever made them (ADR 0059). Absent from
   * a core older than this release, so check for it before use.
   */
  reports: TemplateReportServices & Partial<PublishedReportServices>;
  /**
   * Share links to published reports (ADR 0059), in the web app and the worker. Absent from a core
   * older than this release, so check for it before use.
   */
  shareLinks?: ShareLinkServices;
  /**
   * Sessions as a member, which only a plugin can start (ADR 0030). Absent from a core older than
   * this release, so check for it before use.
   */
  sessions?: OperateAsServices;
  /**
   * Support actions for a host's staff: resend a verification or an invitation email. Offered in
   * the web app's process; in the worker each rejects. Absent from a core older than this
   * release, so check for it before use.
   */
  support?: SupportServices;
  /**
   * Deleting a workspace (ADR 0039), in the web app and the worker. Absent from a core older than
   * this release, so check for it before use.
   */
  workspaces?: WorkspaceDeletionServices;
  /**
   * Email through the core's own email setup, in the web app and the worker. Absent from a core
   * older than this release, so check for it before use.
   */
  mail?: MailServices;
  /**
   * A written summary of a report (ADR 0059), in the web app and the worker. Absent from a core
   * older than this release, so check for it before use.
   */
  ai?: AiServices;
  /**
   * Reading and pruning the audit log of the workspaces `auditLog` says yes to, in the web app and
   * the worker. It reaches any workspace by id, so check who's asking before you show one. Absent
   * from a core older than this release, so check for it before use.
   */
  audit?: AuditServices;
  /**
   * Numbers for many brands at once, in the web app and the worker. Absent from a core older than
   * this release, so check for it before use.
   */
  query?: QueryServices;
  /**
   * Many brands' targets and their pace, in the web app and the worker. Absent from a core older
   * than this release, so check for it before use.
   */
  goals?: GoalServices;
  /**
   * Workspaces' SAML identity providers (ADR 0064). In the web app and the worker, and in either only
   * with DATABASE_SYSTEM_URL. A plugin reaches only the ones it registered.
   */
  sso?: SsoServices;
}

export interface BackcastPlugin {
  /**
   * A unique name, shown in errors: a package name works well. Reports made from the plugin's
   * templates record it, so don't change it once they exist.
   */
  name: string;
  services?: HostServices;
  /**
   * Called once when the web app or the worker starts, with the core's services for this plugin.
   * It isn't awaited: start any long-running work (a rollout queue, a schedule) from here. A throw
   * or a rejection is logged, and the core carries on without it.
   */
  start?: (core: CoreServices) => void | Promise<void>;
}

/** Declares a plugin. It returns its argument; the point is the type check. */
export function definePlugin(plugin: BackcastPlugin): BackcastPlugin {
  return plugin;
}

/** How long a host's keyring may take to come up before the attempt fails. */
export const KEYRING_TIMEOUT_MS = 30_000;

/**
 * Makes the host's keyring, failing if it takes longer than `timeoutMs`: a key service that never
 * answers would otherwise hold every credential operation, or the worker's startup, forever.
 */
export function startHostKeyring(
  make: NonNullable<HostServices["masterKeyring"]>,
  timeoutMs = KEYRING_TIMEOUT_MS,
): Promise<MasterKeyring> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the host's master keyring took longer than ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  return Promise.race([Promise.resolve().then(make), timeout]).finally(() => clearTimeout(timer));
}

/** How long the core waits for the host's onOperateAs before ending the session it started. */
export const OPERATE_AS_HOOK_TIMEOUT_MS = 10_000;

/**
 * Tells the host's onOperateAs of a session, failing if it takes longer than `timeoutMs`.
 */
export function tellOperateAs(
  hook: NonNullable<HostServices["onOperateAs"]>,
  event: OperateAsEvent,
  timeoutMs = OPERATE_AS_HOOK_TIMEOUT_MS,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the host's onOperateAs took longer than ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  const told = Promise.resolve().then(() => hook({ ...event, staff: { ...event.staff } }));
  return Promise.race([told.then(() => undefined), timeout]).finally(() => clearTimeout(timer));
}

/**
 * Asks the host's allowOperateAsWrite about a session, failing if it takes longer than
 * `timeoutMs`.
 */
export function askOperateAsWrite(
  hook: NonNullable<HostServices["allowOperateAsWrite"]>,
  check: OperateAsWriteCheck,
  timeoutMs = OPERATE_AS_HOOK_TIMEOUT_MS,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the host's allowOperateAsWrite took longer than ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  const asked = Promise.resolve().then(() => hook({ ...check, staff: { ...check.staff } }));
  return Promise.race([asked.then((answer) => answer === true), timeout]).finally(() =>
    clearTimeout(timer),
  );
}

/** How long the core waits for a host's auditLog before going by its last answer. */
export const AUDIT_LOG_TIMEOUT_MS = 2_000;

/**
 * Asks the host whether a workspace keeps an audit log, failing if it takes longer than
 * `timeoutMs` or answers anything but true or false.
 */
export function askAuditLog(
  hook: NonNullable<HostServices["auditLog"]>,
  workspace: HostWorkspace,
  timeoutMs = AUDIT_LOG_TIMEOUT_MS,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the host's auditLog took longer than ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  const asked = Promise.resolve()
    .then(() => hook({ id: workspace.id, slug: workspace.slug }))
    .then((answer: unknown) => {
      if (typeof answer !== "boolean") {
        throw new TypeError("the host's auditLog must answer true or false");
      }
      return answer;
    });
  return Promise.race([asked, timeout]).finally(() => clearTimeout(timer));
}

/** How many syncs a workspace may run at once unless a host says otherwise. */
export const SYNC_CONCURRENCY_DEFAULT = 2;
/** The most syncs a workspace may run at once, whatever a host answers. */
export const SYNC_CONCURRENCY_MAX = 10;
/** How long the core waits for a host's syncConcurrency before going by the default. */
export const SYNC_CONCURRENCY_TIMEOUT_MS = 2_000;

/**
 * How many syncs the host lets a workspace run at once, at most SYNC_CONCURRENCY_MAX. Never
 * rejects: a throw, an answer that isn't a whole number of at least 1, or none within `timeoutMs`
 * goes to `onError`, and the answer is SYNC_CONCURRENCY_DEFAULT. With no hook it's undefined.
 */
export async function askSyncConcurrency(
  hook: HostServices["syncConcurrency"],
  workspace: HostWorkspace,
  onError: (error: unknown) => void,
  timeoutMs = SYNC_CONCURRENCY_TIMEOUT_MS,
): Promise<number | undefined> {
  if (!hook) return undefined;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the host's syncConcurrency took longer than ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  const asked = Promise.resolve().then(() => hook({ id: workspace.id, slug: workspace.slug }));
  try {
    const answer: unknown = await Promise.race([asked, timeout]);
    if (!Number.isInteger(answer) || (answer as number) < 1) {
      throw new TypeError("the host's syncConcurrency must answer a whole number of at least 1");
    }
    return Math.min(answer as number, SYNC_CONCURRENCY_MAX);
  } catch (error) {
    onError(error);
    return SYNC_CONCURRENCY_DEFAULT;
  } finally {
    clearTimeout(timer);
  }
}

/** How long the core waits for a host's report templates before listing without them. */
export const REPORT_TEMPLATES_TIMEOUT_MS = 2_000;

/**
 * Asks the host for its report templates, failing if it takes longer than `timeoutMs`: the pickers
 * wait on the answer, so a slow host would otherwise hold New report and the builder.
 */
export function askHostTemplates(
  service: NonNullable<HostServices["reportTemplates"]>,
  workspace: HostWorkspace,
  brand: HostTemplateBrand,
  timeoutMs = REPORT_TEMPLATES_TIMEOUT_MS,
): Promise<readonly unknown[]> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the host's report templates took longer than ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  const answer = Promise.resolve()
    .then(() => service(workspace, brand))
    .then((list): readonly unknown[] => {
      if (!Array.isArray(list)) throw new Error("the host's report templates aren't a list");
      return list as readonly unknown[];
    });
  return Promise.race([answer, timeout]).finally(() => clearTimeout(timer));
}

/** How long the core waits for a host's memberScopes before offering no scopes. */
export const MEMBER_SCOPES_TIMEOUT_MS = 2_000;

/**
 * Asks the host's memberScopes about a workspace, failing if it takes longer than `timeoutMs`.
 * Only `true` is a yes.
 */
export function askMemberScopes(
  service: NonNullable<HostServices["memberScopes"]>,
  workspace: HostWorkspace,
  timeoutMs = MEMBER_SCOPES_TIMEOUT_MS,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the host's memberScopes took longer than ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  const asked = Promise.resolve()
    .then(() => service(workspace))
    .then((answer) => answer === true);
  return Promise.race([asked, timeout]).finally(() => clearTimeout(timer));
}

/** How long the core waits for a host's customHost or customOrigin. */
export const CUSTOM_HOST_TIMEOUT_MS = 2_000;

/** How long the core waits for a host's sso.providerFor. */
export const SSO_TIMEOUT_MS = 2_000;

/** How long the core waits for a host's frame before drawing its own. */
export const FRAME_TIMEOUT_MS = 2_000;

/**
 * Asks a host something a request waits for, failing if it takes longer than `timeoutMs`.
 * `service` is the hook's name, for the error.
 */
export function askWithin<T>(
  service: HostServiceName,
  timeoutMs: number,
  ask: () => T | Promise<T>,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the host's ${service} took longer than ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  return Promise.race([Promise.resolve().then(ask), timeout]).finally(() => clearTimeout(timer));
}

/** Two plugins set the same host service, or two share a name. Thrown at startup. */
export class PluginConflictError extends Error {
  override readonly name = "PluginConflictError";
}

/**
 * Which plugin set each host service, by the plugin's name: what the core records where it must
 * remember a service's owner (a report made from a host template keeps the plugin's name). Run
 * resolveHostServices first; it refuses two owners for one service.
 */
export function hostServiceOwners(
  plugins: readonly BackcastPlugin[],
): Partial<Record<HostServiceName, string>> {
  const owners: Partial<Record<HostServiceName, string>> = {};
  for (const plugin of plugins) {
    for (const [key, value] of Object.entries(plugin.services ?? {})) {
      if (value !== undefined) owners[key as HostServiceName] ??= plugin.name;
    }
  }
  return owners;
}

/**
 * The host services the plugins set, each from the one plugin that set it. Throws
 * PluginConflictError when two plugins set the same service, rather than picking one silently.
 */
export function resolveHostServices(plugins: readonly BackcastPlugin[]): HostServices {
  const names = new Set<string>();
  const owners = new Map<HostServiceName, string>();
  const resolved: Record<string, unknown> = {};
  for (const plugin of plugins) {
    if (names.has(plugin.name)) {
      throw new PluginConflictError(
        `Two plugins are named "${plugin.name}". Plugin names must be unique.`,
      );
    }
    names.add(plugin.name);
    for (const [key, value] of Object.entries(plugin.services ?? {})) {
      if (value === undefined) continue;
      const service = key as HostServiceName;
      const owner = owners.get(service);
      if (owner !== undefined) {
        throw new PluginConflictError(
          `Plugins "${owner}" and "${plugin.name}" both set the host service "${service}". ` +
            "Only one plugin may set each host service: remove it from one of them.",
        );
      }
      owners.set(service, plugin.name);
      resolved[service] = value;
    }
  }
  return resolved as HostServices;
}

/**
 * Calls each plugin's `start` with its own CoreServices (`core(plugin)`), without waiting for it.
 * A plugin that throws or rejects is reported to `onError`, and the others still start.
 */
export function startPlugins(
  plugins: readonly BackcastPlugin[],
  core: (plugin: BackcastPlugin) => CoreServices,
  onError: (plugin: BackcastPlugin, error: unknown) => void,
): void {
  for (const plugin of plugins) {
    const start = plugin.start;
    if (!start) continue;
    void Promise.resolve()
      .then(() => start(core(plugin)))
      .catch((error: unknown) => onError(plugin, error));
  }
}
