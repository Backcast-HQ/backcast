// Every server action, with how the person who ran it is told what became of it (docs/ui.md,
// "Telling people what happened"). This reads the source, so a new action fails here until someone
// decides, and so does a component that runs one without telling anybody. What the hooks do is
// tested in action-result.test.ts and e2e/action-results.spec.ts.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..");

/** Answers `done`, which is a toast. An error is in its form, or a toast where there's none. */
const TOAST: Record<string, string[]> = {
  people: ["revokeInvite", "changeRole", "changeAccess", "removeFromWorkspace"],
  connections: [
    "setSwitch",
    "syncNow",
    "backfillAction",
    "acceptLiveIdDeletions",
    "removeConnectionAction",
    "savePick",
    "pausePick",
    "removePick",
  ],
  settings: [
    "setAlerts",
    "setConnectorVisibility",
    "addApp",
    "editApp",
    "removeApp",
    "saveAi",
    "removeAi",
    "revokeKey",
    "turnOffMcpAction",
  ],
  brands: [
    "saveBrandSettings",
    "saveBrandTheme",
    "saveBrandLogo",
    "removeLogo",
    "savePurchaseActions",
    "saveLeadActions",
    "saveLeadEvents",
    "saveCallRailLeads",
    "changeBrandPart",
    "setCategory",
  ],
  "their own account": ["savePassword", "removeWay"],
  "reports and share links": [
    "saveReportAction",
    "publishReportAction",
    "discardDraftAction",
    "restoreReportAction",
    "useTemplateProposalAction",
    "keepMineAction",
    "detachReportAction",
    "resetDashboardAction",
    "saveTemplateAction",
    "updateTemplateAction",
    "deleteTemplateAction",
    "revokeShareLinkAction",
  ],
  "targets, engagements and efforts": [
    "editEngagement",
    "setEngagementStatus",
    "addTarget",
    "acceptTargetDraft",
    "changeTargetValue",
    "shareTarget",
    "removeTarget",
    "changeEfforts",
    "editEffort",
  ],
  "notes and conversations": [
    "addNote",
    "editNote",
    "deleteNote",
    "acceptNoteDraft",
    "deleteConversationAction",
  ],
  "fields, lookups and metrics": [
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
  ],
};

/** Goes on to a page that can't say what was done, so the component that ran it does (`moved`). */
const MOVED: Record<string, string> = {
  removeWorkspaceLoginAction: "components/remove-login.tsx",
  setConversionMetricAction: "components/conversion-metric-form.tsx",
  saveSeoSettingsAction: "components/seo-settings-form.tsx",
  scheduleDeletionAction: "components/delete-workspace.tsx",
  cancelDeletionAction: "components/deletion-scheduled.tsx",
  deleteReportAction: "components/reports/report-dialogs.tsx",
};

/** The exceptions: no toast for a success, by why. */
const ELSEWHERE: Record<string, string[]> = {
  "opens what it made, or the next step, which shows it": [
    "createWorkspaceAction",
    "addBrandAction",
    "addEngagement",
    "createReportAction",
    "duplicateReportAction",
    "openDemo",
    "acceptInvite",
    "addLoginAction",
    "addHttpLoginAction",
    "addWorkspaceLoginAction",
  ],
  "goes back to Connections, which says what connected in a toast (added-connections.tsx); accounts that didn't connect are listed where they were ticked":
    [
      "connectSheetAction",
      "connectAccountsAction",
      "connectGoogleAccountsAction",
      "connectPageAccountsAction",
      "connectHttpAction",
    ],
  "goes back to Conversions, which says so in a toast (said-on-arrival.tsx), or asks again": [
    "resetDashboardToType",
  ],
  "goes to Google or Microsoft, and back to Your account, which says so in a toast (said-on-arrival.tsx)":
    ["addWay"],
  "lists how each account went, in place": ["mapAccountsAction"],
  "shows something to keep: a key or a link, in the dialog that made it": [
    "inviteMember",
    "createShareLinkAction",
    "createKey",
    "turnOnMcpAction",
    "regenerateMcpKeyAction",
  ],
  "reads, tests or previews something: its answer is what the page shows, or copies": [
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
  ],
  "signs in or out, or ends a session: the page it goes to says so, and says nothing about an account in a toast":
    [
      "signIn",
      "signUp",
      "signInWith",
      "continueWithEmail",
      "signOut",
      "signInAgainAction",
      "signInAgain",
      "endOperateAsAction",
    ],
  "signed out: the page that asked says what comes next, the same for every address, or goes on to signing in":
    [
      "forgotPassword",
      "openReset",
      "resetPassword",
      "mailLink",
      "followLink",
      "openConfirmation",
      "confirmAddress",
      "openDisowned",
      "setOwnPassword",
    ],
  "signs in, on to a page that says so in a toast (sign-in-news.tsx)": [
    "heldWithPassword",
    "heldAsOwner",
  ],
  "notes that the walkthrough was closed, which nobody asked for": ["walkthroughDone"],
};

/** Browser components that call a server action without useFormAction or useAct, and why. */
const RUNS_ITSELF: Record<string, string> = {
  "components/reports/report-builder.tsx":
    "its changes go one at a time through a queue of its own; a press is a toast, an autosave a quiet line, and an error stays over the edits it's about",
  "components/fields/lookup-unnamed.tsx": "reads the values it lists, and says there if it can't",
  "components/reports/report-canvas.tsx":
    "draws the preview it asks for, and says there if it can't",
  "components/flags/flag-row.tsx":
    "hands them to NoteForm and DeleteNote, which run them through useAct",
  "app/(auth)/auth-form.tsx":
    "signed out: the form shows its error, and success goes to another page",
  "app/(auth)/email-first.tsx":
    "signed out: the form shows its error, and success goes to another page or asks for a password",
  "app/(auth)/sign-in/account/held-forms.tsx":
    "signed out: each form shows its error, and success goes on, signed in",
  "app/(auth)/sign-in/account/link/follow-link.tsx":
    "signed out: success goes on to the page that asked for the link",
  "app/(auth)/use-page-form.ts": "the hook for a signed-out page's forms, which have no toasts",
  "app/(auth)/forgot-password/forgot-form.tsx": "signed out: the page answers in place of the form",
  "app/(auth)/confirm-address/confirm-form.tsx":
    "signed out: the form shows its error, and success goes on, signed in",
  "app/(auth)/reset-password/reset-form.tsx":
    "signed out: the form shows its error, and success goes on to signing in, which says so",
};

/** Forms that post to a server action with no hook, and why. */
const BARE_FORMS: Record<string, string> = {
  "app/(app)/page.tsx": "opens the demo workspace",
  "app/(app)/account/page.tsx": "signs out, to sign in again",
  "components/account-menu.tsx": "signs out",
  "components/operate-as-banner.tsx": "ends the session, on to a page that says so",
  "app/(auth)/invite/[token]/page.tsx": "signs out",
  "app/(auth)/social-buttons.tsx": "goes to Google or Microsoft",
  "app/(auth)/auth/refused/page.tsx": "signs out",
  "app/(auth)/auth/sso-needed/page.tsx": "signs out",
  "app/(auth)/auth/sso/refused/page.tsx": "signs out",
};

const SKIP = new Set(["node_modules", ".next", "test", "test-results", "playwright-report", "e2e"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name) || name.startsWith("e2e-")) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [relative(WEB, path)] : [];
  });
}

const source = (path: string) => readFileSync(join(WEB, path), "utf8");
const all = ["app", "components", "lib"].flatMap((dir) => files(join(WEB, dir)));

/** Each server action: its file, its name and its own source. */
const actions = all.flatMap((file) => {
  const text = source(file);
  if (!text.trimStart().startsWith('"use server"')) return [];
  const starts = [
    ...text.matchAll(/^export (?:const (\w+) = workspaceAction\(|async function (\w+)\()/gm),
  ];
  return starts.map((m, i) => ({
    file,
    name: (m[1] ?? m[2]) as string,
    body: text.slice(m.index, starts[i + 1]?.index),
  }));
});
const names = new Set(actions.map((a) => a.name));

describe("server actions and what the person is told", () => {
  const toasts = Object.values(TOAST).flat();
  const listed = [...toasts, ...Object.keys(MOVED), ...Object.values(ELSEWHERE).flat()];

  it("finds them", () => {
    expect(actions.length).toBeGreaterThan(100);
  });

  it("says for each one how its result is told", () => {
    expect(actions.map((a) => a.name).filter((name) => !listed.includes(name))).toEqual([]);
  });

  it("lists none twice, and none that's gone", () => {
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.filter((name) => !names.has(name))).toEqual([]);
  });

  it("has the words for every toast", () => {
    // An action's own, or its helper's: changeGoals and the like answer what the change returns.
    const says = /\bdone\b|\bchange(Goals|Notes|Fields|Lookups|Metrics|Pick|Ticked)\(/;
    const silent = actions.filter((a) => toasts.includes(a.name) && !says.test(a.body));
    expect(silent.map((a) => `${a.file}: ${a.name}`)).toEqual([]);
  });

  it("has the words for every action that moves on", () => {
    for (const [name, file] of Object.entries(MOVED)) {
      expect(source(file), `${name} in ${file}`).toMatch(/\bmoved\b/);
    }
  });

  it("answers a refusal in words, never by throwing", () => {
    // What a person may not do is said to them; thrown, it's an error page.
    const throwing = actions.filter((a) => /throw new Error\(/.test(a.body));
    expect(throwing.map((a) => `${a.file}: ${a.name}`)).toEqual([]);
  });
});

describe("the components that run them", () => {
  const client = all.filter((file) => /^"use client"/.test(source(file).trimStart()));

  /** The ones that import an action to run, not only its types. */
  const running = client.filter((file) =>
    [...source(file).matchAll(/import \{([^}]*)\} from "[^"]*actions?\.tsx?"/g)].some((m) =>
      (m[1] ?? "").split(",").some((name) => names.has(name.trim())),
    ),
  );
  const untold = running.filter(
    (file) => !/from "[^"]*(use-action|action-forms)\.tsx?"/.test(source(file)),
  );
  const byHand = client.filter(
    (file) => file !== "lib/use-action.ts" && /\buseActionState\b/.test(source(file)),
  );

  it("tell the result through useFormAction or useAct, or are listed with why", () => {
    expect(running.length).toBeGreaterThan(20);
    expect(untold.filter((file) => !RUNS_ITSELF[file])).toEqual([]);
  });

  it("leave useActionState to the hook", () => {
    expect(byHand.filter((file) => !RUNS_ITSELF[file])).toEqual([]);
  });

  it("are listed only while they need it", () => {
    const needed = [...untold, ...byHand];
    expect(Object.keys(RUNS_ITSELF).filter((file) => !needed.includes(file))).toEqual([]);
  });

  it("post a bare form only where nothing is left to say", () => {
    const bare = all.filter((file) =>
      [...source(file).matchAll(/<form[^>]*\saction=\{([\w.]+)/g)].some((m) =>
        names.has((m[1] ?? "").split(".")[0] ?? ""),
      ),
    );
    expect(bare.sort()).toEqual(Object.keys(BARE_FORMS).sort());
  });

  it("copy to the clipboard through useCopy, which says so", () => {
    const copying = all.filter((file) => source(file).includes("navigator.clipboard"));
    expect(copying).toEqual(["lib/use-copy.ts"]);
  });
});
