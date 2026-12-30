// Every server action, with what it writes to the audit log (ADR 0061) or why it writes nothing.
// This reads the source, so a new action fails here until someone decides. The events themselves
// are written by the @backcast/db function that makes the change (packages/db/test/audit-changes
// tests each one), in the transaction inWorkspace opens. It lists every transaction opened any
// other way too, since those log nothing unless they're given an `audit`.
import { AUDIT_ACTIONS, type AuditAction } from "@backcast/db";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..");
const WORKER = join(WEB, "../worker/src");

/** Actions that write events, and which. */
const LOGGED: Record<string, AuditAction[]> = {
  // People.
  inviteMember: ["member.invited"],
  revokeInvite: ["member.invitation_revoked"],
  acceptInvite: ["member.joined"],
  openDemo: ["member.joined"],
  // Made an admin or owner, someone held to some brands has every one.
  changeRole: ["member.role_changed", "member.scope_changed", "member.invitation_revoked"],
  changeAccess: [
    "member.role_changed",
    "member.scope_changed",
    "api_key.revoked",
    "share_link.revoked",
    "member.invitation_revoked",
  ],
  removeFromWorkspace: [
    "member.removed",
    "api_key.revoked",
    "share_link.revoked",
    "member.invitation_revoked",
  ],
  // Connections and logins.
  addLoginAction: ["login.added", "connection.reconnected"],
  addHttpLoginAction: ["login.added", "connection.reconnected"],
  addWorkspaceLoginAction: ["login.added", "connection.reconnected"],
  removeWorkspaceLoginAction: ["login.removed"],
  connectSheetAction: ["connection.added", "connection.reconnected"],
  connectAccountsAction: ["connection.added", "connection.reconnected"],
  connectGoogleAccountsAction: ["connection.added", "connection.reconnected"],
  connectPageAccountsAction: ["connection.added", "connection.reconnected"],
  connectHttpAction: ["connection.added", "connection.reconnected"],
  mapAccountsAction: ["connection.added", "connection.reconnected"],
  setSwitch: ["connection.changed"],
  setConversionMetricAction: ["connection.changed"],
  savePick: ["connection.changed"],
  pausePick: ["connection.changed"],
  removePick: ["connection.changed"],
  removeConnectionAction: ["connection.removed", "login.removed"],
  // Reports, share links and keys.
  publishReportAction: ["report.published"],
  deleteReportAction: ["report.deleted", "share_link.revoked"],
  createShareLinkAction: ["share_link.created"],
  revokeShareLinkAction: ["share_link.revoked"],
  createKey: ["api_key.created"],
  revokeKey: ["api_key.revoked"],
  // Settings.
  turnOnMcpAction: ["settings.changed", "api_key.created", "api_key.revoked"],
  regenerateMcpKeyAction: ["settings.changed", "api_key.created", "api_key.revoked"],
  turnOffMcpAction: ["settings.changed", "api_key.revoked"],
  setConnectorVisibility: ["settings.changed"],
  addApp: ["platform_app.added"],
  editApp: ["platform_app.changed"],
  removeApp: ["platform_app.removed"],
  saveAi: ["ai_settings.changed"],
  removeAi: ["ai_settings.removed"],
  scheduleDeletionAction: ["workspace.deletion_scheduled"],
  cancelDeletionAction: ["workspace.deletion_canceled"],
  // Sign-ins, in every workspace the account is in, and sessions as a member. Google's and
  // Microsoft's callback, where signInWith leads, logs the same through Better Auth.
  signIn: ["auth.signed_in", "auth.sign_in_failed"],
  signUp: ["auth.signed_in"],
  signInWith: ["auth.signed_in"],
  resetPassword: ["auth.password_changed", "auth.account_claimed"],
  confirmAddress: ["auth.signed_in", "auth.sign_in_failed"],
  setOwnPassword: ["auth.password_changed", "auth.account_claimed"],
  heldWithPassword: ["auth.way_added", "auth.signed_in", "auth.sign_in_failed"],
  heldAsOwner: ["auth.way_added", "auth.signed_in", "auth.account_claimed", "api_key.revoked"],
  // Through a provider's answer (packages/db/src/workspace-sessions.ts and sso-providers.ts).
  continueWithEmail: ["auth.sso_signed_in", "auth.sso_refused", "member.joined"],
  signOut: ["auth.signed_out", "operate_as.ended"],
  signInAgainAction: ["auth.signed_out"],
  signInAgain: ["auth.signed_out"],
  savePassword: ["auth.password_changed", "auth.way_removed", "auth.sign_in_failed"],
  removeWay: ["auth.way_removed", "auth.sign_in_failed"],
  addWay: ["auth.way_added"],
  endOperateAsAction: ["operate_as.ended"],
  // Brands.
  addBrandAction: ["brand.added"],
  saveBrandSettings: ["brand.changed"],
  saveBrandTheme: ["brand.changed"],
  saveBrandLogo: ["brand.changed"],
  removeLogo: ["brand.changed"],
  savePurchaseActions: ["brand.changed"],
  saveLeadActions: ["brand.changed"],
  saveLeadEvents: ["brand.changed"],
  saveCallRailLeads: ["brand.changed"],
  saveSeoSettingsAction: ["brand.changed", "connection.changed"],
  // A new type or starter can put the brand's Dashboard on its new starter, published at once.
  changeBrandPart: ["brand.changed", "report.published"],
  resetDashboardToType: ["report.published"],
};

/** Actions that write nothing, by why. */
const NOT_LOGGED: Record<string, string[]> = {
  "reads or tests something, and changes nothing": [
    "testAi",
    "copyShareLinkAction",
    "readSheetAction",
    "testHttpRequestAction",
    "previewDimension",
    "previewMetric",
    "previewReportAction",
    "unnamedLookupValues",
    "sourceCatalog",
    "checkPick",
    "reportHistoryAction",
    "openReset",
    "openConfirmation",
    "openDisowned",
  ],
  "asked by someone who hasn't shown who they are": ["forgotPassword", "mailLink", "followLink"],
  "a draft, or a template to start one from: no reader sees it until it's published": [
    "createReportAction",
    "saveReportAction",
    "duplicateReportAction",
    "discardDraftAction",
    "restoreReportAction",
    "useTemplateProposalAction",
    "keepMineAction",
    "saveTemplateAction",
    "updateTemplateAction",
    "deleteTemplateAction",
    "detachReportAction",
    "resetDashboardAction",
  ],
  "a brand's day-to-day setup, not who can reach what: targets, metrics, lookups and notes keep histories of their own":
    [
      "addEngagement",
      "editEngagement",
      "setEngagementStatus",
      "addTarget",
      "acceptTargetDraft",
      "changeTargetValue",
      "shareTarget",
      "removeTarget",
      "changeEfforts",
      "editEffort",
      "addNote",
      "editNote",
      "deleteNote",
      "acceptNoteDraft",
      "saveField",
      "addField",
      "acceptFieldDraft",
      "acceptFieldChange",
      "setFieldEnabled",
      "removeField",
      "shareField",
      "copyFields",
      "addLookup",
      "saveLookup",
      "archiveLookup",
      "removeLookup",
      "undoLookupChange",
      "copyLookup",
      "shareLookup",
      "overrideLookupTemplate",
      "resetLookupToTemplate",
      "acceptLookupDraft",
      "addMetric",
      "acceptMetricDraft",
      "addTemplateMetric",
      "editMetric",
      "archiveMetric",
      "removeMetric",
      "setCategory",
    ],
  "loads data; sync runs record it, and a held listing records who released it": [
    "syncNow",
    "backfillAction",
    "acceptLiveIdDeletions",
  ],
  "the person's own, seen by nobody else": [
    "setAlerts",
    "deleteConversationAction",
    "walkthroughDone",
  ],
  "makes the workspace: there's none to ask a host about yet": ["createWorkspaceAction"],
};

/** Where a transaction is opened with withWorkspace or withMember, not inWorkspace, and why. */
const TRANSACTIONS: Record<string, string> = {
  "web app/(app)/actions.ts": "given an audit: joining the demo",
  "web lib/support-services.ts":
    "given an audit: sending an invitation again. Giving back an email slot isn't a change to log",
  "web lib/workspace.ts": "inWorkspace itself",
  "web app/r/[token]/logo/route.ts": "reads",
  "web app/r/[token]/frame-logo/route.ts": "reads",
  "web app/api/shopify/webhooks/[workspaceId]/[appId]/route.ts":
    "erases a customer's pseudonym or records Shopify's request; the worker logs the erasure",
  "web lib/assistant/panel.ts": "reads",
  "web lib/assistant/ask.ts": "the person's own conversation and usage",
  "web lib/ai-drafts.ts": "drafts, which change nothing until a person accepts one",
  "web lib/mcp/tools.ts": "reads",
  "web lib/query-api.ts": "reads, and the query log",
  "web lib/shared-view.ts": "reads, and a share link's view count",
  "worker shop-redact.ts": "given an audit: erasing a store. The rest reads and marks it done",
  "worker connection-purge.ts": "deletes the data of a connection whose removal was logged",
  "worker connection-alerts.ts": "alert emails and their state",
  "worker discover.ts": "efforts from synced campaigns",
  "worker sync-concurrency.ts": "reads the workspace's slug",
  "worker sync.ts": "synced data and its state",
  "worker workspace-purge.ts": "deletes the workspace, its log with it",
};

const SKIP = new Set(["node_modules", ".next", "test", "test-results", "playwright-report", "e2e"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name) || name.startsWith("e2e-")) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("server actions and the audit log", () => {
  const found = files(join(WEB, "app")).flatMap((path) => {
    const text = readFileSync(path, "utf8");
    if (!text.trimStart().startsWith('"use server"')) return [];
    const wrapped = text.matchAll(/^export const (\w+) = workspaceAction\(/gm);
    const plain = text.matchAll(/^export async function (\w+)\(/gm);
    return [...wrapped, ...plain].map((m) => m[1] as string);
  });
  const silent = Object.values(NOT_LOGGED).flat();

  it("finds them", () => {
    expect(found.length).toBeGreaterThan(100);
  });

  it("says for each one what it logs, or why it doesn't", () => {
    const listed = new Set([...Object.keys(LOGGED), ...silent]);
    expect(found.filter((name) => !listed.has(name))).toEqual([]);
  });

  it("lists none twice, none that's gone, and only real events", () => {
    const listed = [...Object.keys(LOGGED), ...silent];
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.filter((name) => !found.includes(name))).toEqual([]);
    for (const events of Object.values(LOGGED)) {
      for (const event of events) expect(AUDIT_ACTIONS).toContain(event);
    }
  });
});

describe("transactions opened without inWorkspace", () => {
  const opened = [
    ...files(join(WEB, "app")).map((p) => ["web", WEB, p] as const),
    ...files(join(WEB, "lib")).map((p) => ["web", WEB, p] as const),
    ...files(WORKER).map((p) => ["worker", WORKER, p] as const),
  ]
    .filter(([, , path]) => /\bwith(Workspace|Member)\(/.test(readFileSync(path, "utf8")))
    .map(([where, root, path]) => `${where} ${relative(root, path)}`);

  it("are each listed, with why they log nothing or that they do", () => {
    expect(opened.sort()).toEqual(Object.keys(TRANSACTIONS).sort());
  });

  it("pass an audit where the list says so", () => {
    for (const [name, why] of Object.entries(TRANSACTIONS)) {
      if (!why.startsWith("given an audit")) continue;
      const [where, ...rest] = name.split(" ");
      const root = where === "web" ? WEB : WORKER;
      expect(readFileSync(join(root, rest.join(" ")), "utf8"), name).toMatch(/\{ audit \}/);
    }
  });
});
