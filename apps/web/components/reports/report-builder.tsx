"use client";

import {
  checkDefinition,
  COMPARES,
  MAX_TABS,
  MODULE_TYPES,
  RANGE_LABELS,
  RANGE_PRESETS,
  type Compare,
  type Control,
  type Module,
  type RangePreset,
  type ReportDefinition,
  type BrandType,
  type StarterTab,
} from "@backcast/reporting";
import { Alert, Badge, Button, cn, Field, Input, Modal, ModalButtons, Select } from "@backcast/ui";
import Link from "next/link";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import {
  detachReportAction,
  discardDraftAction,
  resetDashboardAction,
  keepMineAction,
  useTemplateProposalAction,
  publishReportAction,
  reportHistoryAction,
  restoreReportAction,
  saveReportAction,
  type DraftReportState,
  type HistoryEntryView,
} from "../../app/(app)/w/[slug]/b/[brandId]/reports/actions.ts";
import { AUTOSAVE_MS, autosaveDue, historyLabel, historyWhen } from "../../lib/report-autosave.ts";
import { inSentence } from "../../lib/labels.ts";
import { proposalChanges } from "../../lib/report-proposal.ts";
import { addTemplateTab } from "../../lib/report-templates.ts";
import { definitionThumbnail, thumbnail } from "../../lib/report-thumbnail.ts";
import { AddTabDialog } from "./add-tab-dialog.tsx";
import { LIBRARY_DRAG, ModuleLibrary, isLibraryItem, type LibraryItem } from "./module-library.tsx";
import { SaveTemplateButton } from "./template-dialogs.tsx";
import {
  addFilterControl,
  addStarterTab,
  addTab,
  canAddModule,
  canAddTab,
  columnName,
  containerOf,
  modulesIn,
  noRoomToCopy,
  duplicateModule,
  duplicateTab,
  idsIn,
  dropModule,
  insertModule,
  mintId,
  moveModule,
  moveTab,
  placeModule,
  putControl,
  putModule,
  removeControl,
  removeModule,
  resizeModule,
  removeTab,
  renameTab,
  suggestedModule,
} from "../../lib/report-edit.ts";
import { ReportCanvas, usePreview } from "./report-canvas.tsx";
import {
  COMPARE_WORDS,
  ModuleEditor,
  TYPE_HELP,
  TYPE_LABELS,
  type Choice,
  type MetricOption,
} from "./module-editor.tsx";

/**
 * The report builder (ADR 0019): the report's name, its controls, its tabs and each tab's modules,
 * edited here and saved as a whole to the report's draft, by itself a moment after each edit or at
 * once with Save. The definition is checked here before a save and again on the server. When
 * someone else saved the report first, saving stops and the edits stay on the page. Leaving with
 * changes unsaved asks first.
 */
export function ReportBuilder({
  slug,
  brandId,
  reportId,
  initialName,
  initial,
  loadedAt: firstLoadedAt,
  publishedVersion: firstPublished,
  viewHref,
  brandType,
  metrics,
  dimensions,
  engagements,
  starters = [],
  templates = [],
  locked: firstLocked = false,
  linked: firstLinked = false,
  proposal: firstProposal = null,
  canDetach = false,
  canPublish = false,
  canSaveTemplates = false,
  dashboard = false,
}: {
  slug: string;
  brandId: string;
  reportId: string;
  initialName: string;
  initial: ReportDefinition;
  loadedAt: string;
  /** The version readers see; null until the first publish. */
  publishedVersion: number | null;
  viewHref: string;
  /** The brand's type, which decides what a new module starts with. */
  brandType: BrandType;
  metrics: readonly MetricOption[];
  dimensions: readonly Choice[];
  engagements: readonly Choice[];
  /** Each starter's tab for this brand, for Add tab. */
  starters?: readonly { key: string; name: string; description: string; tab: StarterTab }[];
  /**
   * Whether the report keeps to a locked host template: only its name and its controls' starting
   * values can change (ADR 0019, "Amendment: host templates").
   */
  locked?: boolean;
  /** Whether it was made from a host's template and still follows it, locked or not. */
  linked?: boolean;
  /** A template's new version waiting for review, on an unlocked report from a template. */
  proposal?: { entryId: string; version: number; definition: ReportDefinition } | null;
  /** Whether this person may detach it from its template (owners and admins). */
  canDetach?: boolean;
  /** Whether this person may publish it (owners and admins); members edit the draft only. */
  canPublish?: boolean;
  /** Whether this person may save a page or the report as a template (owners and admins). */
  canSaveTemplates?: boolean;
  /** The brand's Dashboard: it can be reset to the core's starter. */
  dashboard?: boolean;
  /** Saved pages beyond the starters (the workspace's own), for Add tab, each under its source. */
  templates?: readonly {
    key: string;
    name: string;
    description: string;
    source: string;
    definition: ReportDefinition;
  }[];
}) {
  const [name, setName] = useState(initialName);
  const [definition, setDefinition] = useState(initial);
  const [tabId, setTabId] = useState(initial.tabs[0]?.id ?? "");
  // The `updated_at` the last answer gave. A ref, so a change queued behind another sends the one
  // that change left, never the one it started with.
  const loaded = useRef(firstLoadedAt);
  // Every change goes through this queue, one at a time: an autosave on its way finishes before a
  // Publish, Discard or Restore starts, so none of them is refused as a conflict with your own save.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // The revision a save last failed at: autosave waits for the next edit (or Save) before trying
  // again, rather than retrying every second.
  const failedAt = useRef<number | null>(null);
  const [published, setPublished] = useState(firstPublished);
  const [locked, setLocked] = useState(firstLocked);
  const [linked, setLinked] = useState(firstLinked || firstLocked);
  const [proposal, setProposal] = useState(firstProposal);
  const [startingValues, setStartingValues] = useState<"mine" | "template">("mine");
  const [dirty, setDirty] = useState(false);
  // Set when someone else changed the report: nothing saves from this page until it's reloaded.
  const [stopped, setStopped] = useState(false);
  const [status, setStatus] = useState<{
    tone: "saved" | "error";
    text: string;
    problems?: string[];
  } | null>(null);
  const [saving, startSaving] = useTransition();
  // Counts edits, so a save only marks the page saved if nothing changed while it was on its way.
  const revision = useRef(0);
  const changed = () => {
    revision.current += 1;
    setDirty(true);
    setStatus(null);
  };
  const edit = (next: ReportDefinition) => {
    setDefinition(next);
    changed();
  };
  // Where focus goes when the focused control goes away (a removed module or tab).
  const modulesHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    // In-app links don't unload the page, so they ask here instead.
    const leave = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!link || link.hasAttribute("download") || link.getAttribute("target") === "_blank") {
        return;
      }
      if (!window.confirm("Leave without saving? Your changes to this report will be lost.")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", leave, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", leave, true);
    };
  }, [dirty]);

  const tab = definition.tabs.find((t) => t.id === tabId) ?? definition.tabs[0];
  // The module the panel edits, on the open tab.
  const [selected, setSelected] = useState<string | null>(null);
  const chosen = (!locked && tab?.modules.find((m) => m.id === selected)) || null;
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const { preview, loading, error } = usePreview({
    slug,
    brandId,
    tabId: tab?.id ?? "",
    definition,
  });
  // Selecting shows the module's settings; focus goes to them, so the keyboard follows.
  const select = (id: string) => {
    if (id === selected) return;
    setSelected(id);
    requestAnimationFrame(() => {
      panelHeading.current?.focus({ preventScroll: true });
      // Below 1024 px the settings are a sheet over the foot of the screen: the module goes to the
      // top, where the sheet doesn't cover it.
      if (window.matchMedia("(max-width: 1023.98px)").matches) {
        document
          .querySelector(`[data-cell="${CSS.escape(id)}"]`)
          ?.scrollIntoView({ block: "start", behavior: "instant" });
      }
    });
  };
  // Done: back to the module, so the keyboard carries on from where it was.
  const deselect = (id: string) => {
    setSelected(null);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-cell="${CSS.escape(id)}"] button`)?.focus(),
    );
  };
  /** A new module from the library, with suggested settings. */
  const make = (item: LibraryItem): Module =>
    item === "section heading"
      ? // A section heading is a preset, not a type: a text module with a heading and a subtitle.
        { id: mintId("heading", idsIn(definition)), type: "text", title: "New section" }
      : suggestedModule(item, mintId(item, idsIn(definition)), brandType);
  // A new module goes after the selected one, or last, and opens.
  const add = (item: LibraryItem) => {
    if (!tab || !canAddModule(definition, tab.id)) return;
    const made = make(item);
    const { module, after } = placeNew(made);
    edit(insertModule(definition, tab.id, module, after));
    select(made.id);
  };
  // The library tile being dragged onto the page, if one is.
  const [adding, setAdding] = useState<LibraryItem | null>(null);
  // A tile let go on the page goes where it landed, and opens, as any add does.
  const drop = (item: LibraryItem, before: number, into: string | null) => {
    setAdding(null);
    if (!tab || !canAddModule(definition, tab.id)) return;
    const made = make(item);
    edit(dropModule(definition, tab.id, made, before, into));
    select(made.id);
  };
  /**
   * Where a new module goes: after the selected one, in the same place (in its column, or last in
   * a selected column), or last on the page. A column always goes on the page.
   */
  const placeNew = (made: Module): { module: Module; after: string | null } => {
    if (!tab || !chosen) return { module: made, after: null };
    const into = chosen.type === "column" ? chosen.id : containerOf(chosen, tab.modules);
    if (made.type === "column" || into === null) return { module: made, after: chosen.id };
    const after =
      chosen.type === "column" ? (modulesIn(tab.modules, into).at(-1)?.id ?? chosen.id) : chosen.id;
    return { module: { ...made, column: into }, after };
  };
  const metricLabel = (key: string) => metrics.find((m) => m.key === key)?.label ?? key;
  const dimensionLabel = (key: string) => dimensions.find((d) => d.key === key)?.label ?? key;

  const enqueue = (run: () => Promise<unknown>) => {
    startSaving(async () => {
      const next = queue.current.then(run, run);
      queue.current = next.catch(() => undefined);
      await next;
    });
  };

  const baseForm = () => {
    const form = new FormData();
    form.set("slug", slug);
    form.set("brandId", brandId);
    form.set("reportId", reportId);
    form.set("loadedAt", loaded.current);
    return form;
  };

  // A refused change: someone else saved first, or the report was deleted, stops saving here.
  const refused = (answer: {
    error: string;
    problems?: string[];
    conflict?: true;
    gone?: true;
  }) => {
    if (answer.conflict || answer.gone) setStopped(true);
    setStatus({
      tone: "error",
      text: answer.error,
      ...(answer.problems ? { problems: answer.problems } : {}),
    });
  };

  // Publishes what's saved: with unsaved edits the button waits for a save, so readers get exactly
  // the draft the person saw.
  const publish = () => {
    enqueue(async () => {
      let answer: Awaited<ReturnType<typeof publishReportAction>>;
      try {
        answer = await publishReportAction(baseForm());
      } catch {
        setStatus({ tone: "error", text: "The report couldn't be published. Try again." });
        return;
      }
      if ("published" in answer && answer.published) {
        loaded.current = answer.updatedAt;
        setPublished(answer.version);
        setStatus({
          tone: "saved",
          text: `Published as version ${answer.version}. Readers see it now.`,
        });
      } else if ("error" in answer) {
        refused(answer);
      }
    });
  };

  // Detach: the report stops following its template, and everything can be edited again.
  const detach = () => {
    enqueue(async () => {
      let answer: Awaited<ReturnType<typeof detachReportAction>>;
      try {
        answer = await detachReportAction(baseForm());
      } catch {
        setStatus({ tone: "error", text: "The report couldn't be detached. Try again." });
        return;
      }
      if ("done" in answer && answer.done) {
        loaded.current = answer.updatedAt;
        setLocked(false);
        setLinked(false);
        setProposal(null);
        setStatus({ tone: "saved", text: "Detached: this report no longer follows its template." });
      } else if ("error" in answer) {
        refused(answer);
      }
    });
  };

  // Keep mine: the report stays as it is and follows that template version, so it stops asking.
  const keepMine = (version: number) => {
    enqueue(async () => {
      const form = baseForm();
      form.set("version", String(version));
      let answer: Awaited<ReturnType<typeof keepMineAction>>;
      try {
        answer = await keepMineAction(form);
      } catch {
        setStatus({ tone: "error", text: "That didn't work. Try again." });
        return;
      }
      if ("done" in answer && answer.done) {
        setProposal(null);
        setStatus({
          tone: "saved",
          text: `Kept your version. Template version ${version} won't ask again.`,
        });
      } else if ("error" in answer) {
        setStatus({ tone: "error", text: answer.error });
      }
    });
  };

  const saveable = checkDefinition(definition).ok && name.trim().length > 0;

  // Sends the report as it is now. True when it saved. A save by itself says "Draft saved." rather
  // than "Saved."; it never starts with problems to list.
  const sendSave = async (
    sent: { name: string; definition: ReportDefinition; revision: number },
    auto: boolean,
  ): Promise<boolean> => {
    const form = baseForm();
    form.set("name", sent.name);
    form.set("definition", JSON.stringify(sent.definition));
    let answer: Awaited<ReturnType<typeof saveReportAction>>;
    try {
      answer = await saveReportAction(form);
    } catch {
      failedAt.current = sent.revision;
      setStatus({
        tone: "error",
        text: "The report couldn't be saved. Your changes are still here: try again.",
      });
      return false;
    }
    if ("saved" in answer && answer.saved) {
      loaded.current = answer.updatedAt;
      failedAt.current = null;
      // Edits made while the save was on its way aren't in it: they're still unsaved.
      if (revision.current === sent.revision) {
        setDirty(false);
        setStatus({ tone: "saved", text: auto ? "Draft saved." : "Saved." });
      }
      return true;
    }
    failedAt.current = sent.revision;
    if ("error" in answer) refused(answer);
    return false;
  };

  const save = (auto = false) => {
    const checked = checkDefinition(definition);
    if (!checked.ok) {
      setStatus({
        tone: "error",
        text: "The report can't be saved yet.",
        problems: checked.problems,
      });
      return;
    }
    const sent = { name, definition, revision: revision.current };
    enqueue(() => sendSave(sent, auto));
  };

  // Saves the draft a moment after the last edit, each edit restarting the wait, and at once when
  // the page is hidden: another tab, another app, or leaving.
  useEffect(() => {
    const due = autosaveDue({
      dirty,
      saving,
      stopped,
      name,
      valid: checkDefinition(definition).ok,
      failed: failedAt.current === revision.current,
    });
    if (!due) return;
    const timer = window.setTimeout(() => save(true), AUTOSAVE_MS);
    const hidden = () => {
      if (document.visibilityState !== "hidden") return;
      window.clearTimeout(timer);
      save(true);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", hidden);
    };
    // `save` reads the same state these name; it's a new function each render. `status` changes
    // after a failed save, so the effect sees `failedAt` then.
  }, [definition, name, dirty, saving, stopped, status]);

  // Shows the draft a discard or a restore left, in place of what's on the page. If the page was
  // edited after the person asked (`askedAt`), those edits stay: they save over the new draft, which
  // stays in History.
  const showDraft = (answer: DraftReportState, done: string, askedAt: number) => {
    if (!("done" in answer && answer.done)) {
      if ("error" in answer) refused(answer);
      return;
    }
    loaded.current = answer.updatedAt;
    failedAt.current = null;
    if (revision.current !== askedAt) {
      setStatus({
        tone: "saved",
        text: "The draft was replaced, but you changed the report while that was on its way, so your changes stay here and save over it. History has the replaced draft.",
      });
      return;
    }
    const checked = checkDefinition(answer.definition);
    if (!checked.ok) {
      setStatus({ tone: "error", text: "That draft couldn't be shown. Reload the page." });
      return;
    }
    revision.current += 1;
    setName(answer.name);
    setDefinition(checked.definition);
    // The panel's settings were for the replaced draft: close it, so they can't write over it.
    setSelected(null);
    if (!checked.definition.tabs.some((t) => t.id === tabId)) {
      setTabId(checked.definition.tabs[0]?.id ?? "");
    }
    setDirty(false);
    setStatus({ tone: "saved", text: done });
  };

  // Discard and Restore replace the draft. Unsaved edits that can be saved are saved first, so they
  // reach History too; if that save fails, nothing is replaced.
  const change = (
    run: (form: FormData) => Promise<DraftReportState>,
    done: string,
    extra: Record<string, string> = {},
  ) => {
    const pending = dirty && saveable ? { name, definition, revision: revision.current } : null;
    const askedAt = revision.current;
    enqueue(async () => {
      if (pending && !(await sendSave(pending, true))) return;
      const form = baseForm();
      for (const [k, v] of Object.entries(extra)) form.set(k, v);
      try {
        showDraft(await run(form), done, askedAt);
      } catch {
        setStatus({
          tone: "error",
          text: "That didn't work. Your changes are still here: try again.",
        });
      }
    });
  };

  // Unsaved edits a discard or a restore would drop: ones that can't be saved as they are.
  const unsaveable = dirty && !saveable;

  return (
    <div className="flex flex-col gap-4">
      {/* The data-builder parts make way for the open assistant (globals.css). */}
      <div data-builder-head className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Field id="report-name" label="Report name">
            <Input
              id="report-name"
              value={name}
              maxLength={120}
              autoComplete="off"
              onChange={(e) => {
                setName(e.target.value);
                changed();
              }}
            />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => save()} disabled={stopped} pending={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
          {canPublish ? (
            <Button
              variant="secondary"
              onClick={publish}
              disabled={dirty || stopped}
              pending={saving}
              aria-describedby="report-published"
            >
              Publish
            </Button>
          ) : null}
          <HistoryDialog
            slug={slug}
            brandId={brandId}
            reportId={reportId}
            unsaveable={unsaveable}
            disabled={stopped}
            saving={saving}
            onRestore={(entryId) =>
              change(restoreReportAction, "Restored to the draft. Publish to show readers.", {
                entryId,
              })
            }
          />
          {tab && canSaveTemplates ? (
            <SaveTemplateButton
              slug={slug}
              brandId={brandId}
              definition={definition}
              tabId={tab.id}
              tabName={tab.name}
              disabled={!checkDefinition(definition).ok}
            />
          ) : null}
          {dashboard ? (
            <Modal
              title="Reset to the starter?"
              description="The draft becomes the Dashboard starter for this brand's type, as it is now. The draft it replaces stays in History, and readers see the starter only once you publish."
              className="flex flex-col gap-3"
              trigger={(open) => (
                <Button variant="secondary" onClick={open} disabled={stopped} pending={saving}>
                  Reset to the starter
                </Button>
              )}
            >
              {(close) => (
                <>
                  {unsaveable ? (
                    <Alert tone="warning">
                      Your latest changes can't be saved as they are, so they won't be in History.
                      Resetting drops them.
                    </Alert>
                  ) : null}
                  <ModalButtons onCancel={close}>
                    <Button
                      variant="danger"
                      disabled={stopped}
                      pending={saving}
                      onClick={() => {
                        change(
                          resetDashboardAction,
                          "The starter is in the draft. Publish to show readers.",
                        );
                        close();
                      }}
                    >
                      Reset
                    </Button>
                  </ModalButtons>
                </>
              )}
            </Modal>
          ) : null}
          {published !== null ? (
            <Modal
              title="Discard the draft?"
              description={`The draft goes back to version ${published}, as readers see it. The draft you discard stays in History, so you can restore it.`}
              className="flex flex-col gap-3"
              trigger={(open) => (
                <Button variant="secondary" onClick={open} disabled={stopped} pending={saving}>
                  Discard draft
                </Button>
              )}
            >
              {(close) => (
                <>
                  {unsaveable ? (
                    <Alert tone="warning">
                      Your latest changes can't be saved as they are, so they won't be in History.
                      Discarding drops them.
                    </Alert>
                  ) : null}
                  <ModalButtons onCancel={close}>
                    <Button
                      variant="danger"
                      disabled={stopped}
                      pending={saving}
                      onClick={() => {
                        change(
                          discardDraftAction,
                          `Draft discarded: back to version ${published}.`,
                        );
                        close();
                      }}
                    >
                      Discard draft
                    </Button>
                  </ModalButtons>
                </>
              )}
            </Modal>
          ) : null}
          <Button variant="secondary" asChild>
            <Link href={viewHref}>View report</Link>
          </Button>
        </div>
      </div>
      <p id="report-published" className="text-sm text-text-2">
        {canPublish
          ? published === null
            ? "Not published yet: only your team can see this report. Changes save to the draft as you go; Publish to share it."
            : `Readers see version ${published}. Changes save to the draft as you go; Publish to show them.`
          : published === null
            ? "Not published yet: only your team can see this report. Changes save to the draft as you go; an owner or admin publishes it."
            : `Readers see version ${published}. Changes save to the draft as you go; an owner or admin publishes them.`}
      </p>
      <div aria-live="polite" className="text-sm">
        {status?.tone === "saved" ? <p className="text-text-2">{status.text}</p> : null}
        {status?.tone === "error" ? (
          <Alert tone="danger">
            <p>{status.text}</p>
            {status.problems ? (
              <ul className="mt-1 list-disc pl-5">
                {status.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            ) : null}
          </Alert>
        ) : null}
        {stopped ? (
          <Button size="sm" variant="secondary" className="mt-2" onClick={() => location.reload()}>
            Reload the report
          </Button>
        ) : null}
        {dirty && !status ? <p className="text-muted">Unsaved changes.</p> : null}
      </div>

      {linked && (locked || canDetach) ? (
        <div className="flex flex-col gap-2 rounded-md border border-border-strong bg-surface p-3 text-sm">
          <p>
            {locked
              ? "This report follows a locked template: you can change its name and the controls' starting values. Everything else comes from the template."
              : "This report was made from a template. Detach it to stop getting the template's new versions."}
          </p>
          {canDetach ? (
            <Modal
              title="Detach from the template?"
              description="The report keeps everything it has now, and you can change all of it. It won't get the template's new versions, and you can't attach it again: make a new report from the template instead."
              trigger={(open) => (
                <Button
                  size="sm"
                  variant="secondary"
                  className="self-start"
                  onClick={open}
                  disabled={stopped}
                  pending={saving}
                >
                  Detach
                </Button>
              )}
            >
              {(close) => (
                <ModalButtons onCancel={close}>
                  <Button
                    variant="danger"
                    disabled={stopped}
                    pending={saving}
                    onClick={() => {
                      detach();
                      close();
                    }}
                  >
                    Detach
                  </Button>
                </ModalButtons>
              )}
            </Modal>
          ) : null}
        </div>
      ) : null}

      {proposal && linked && !locked ? (
        <TemplateUpdate
          proposal={proposal}
          current={definition}
          title={(m) => moduleTitle(m, metricLabel, dimensionLabel)}
          disabled={stopped}
          saving={saving}
          startingValues={startingValues}
          setStartingValues={setStartingValues}
          unsaveable={unsaveable}
          onUse={() =>
            change(
              async (form) => {
                const answer = await useTemplateProposalAction(form);
                if ("done" in answer && answer.done) setProposal(null);
                return answer;
              },
              `Template version ${proposal.version} is in the draft. Publish to show readers.`,
              { entryId: proposal.entryId, startingValues },
            )
          }
          onKeep={() => keepMine(proposal.version)}
        />
      ) : null}

      {/* The tab strip: the report's tabs as the reader sees them, with the open tab's actions. */}
      <div className="flex flex-col gap-2 border-b border-border pb-3">
        <div className="flex items-end gap-2">
          <div
            role="group"
            aria-label="Tabs"
            className="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto px-1"
          >
            {definition.tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={t.id === tab?.id}
                onClick={() => setTabId(t.id)}
                className={cn(
                  "flex h-11 shrink-0 items-center border-b-2 px-3 text-sm whitespace-nowrap",
                  t.id === tab?.id
                    ? "border-action font-semibold text-text"
                    : "border-transparent text-text-2 hover:text-text",
                )}
              >
                {t.name}
              </button>
            ))}
          </div>
          {locked ? null : (
            <div className="shrink-0 pb-1">
              <AddTabDialog
                disabled={!canAddTab(definition)}
                describedBy={canAddTab(definition) ? undefined : "tabs-full"}
                choices={[
                  ...starters.map((st) => ({
                    key: st.key,
                    name: st.name,
                    description: st.description,
                    thumbnail: thumbnail(st.tab.modules),
                  })),
                  ...templates.map((t) => ({
                    key: t.key,
                    name: t.name,
                    description: t.description,
                    source: t.source,
                    thumbnail: definitionThumbnail(t.definition),
                  })),
                ]}
                onDone={(n, starterKey) => {
                  const starter = starters.find((st) => st.key === starterKey);
                  const template = templates.find((t) => t.key === starterKey);
                  const fitted = template ? addTemplateTab(definition, template.definition) : null;
                  const added = starter
                    ? addStarterTab(definition, { ...starter.tab, name: n })
                    : fitted
                      ? {
                          definition: renameTab(fitted.definition, fitted.id, n),
                          id: fitted.id,
                        }
                      : addTab(definition, n);
                  edit(added.definition);
                  setTabId(added.id);
                }}
              />
            </div>
          )}
        </div>
        {locked || !tab ? null : (
          <div role="group" aria-label={`The ${tab.name} tab`} className="flex flex-wrap gap-2">
            <TabNameDialog
              title="Rename the tab"
              trigger="Rename"
              initial={tab.name}
              onDone={(n) => edit(renameTab(definition, tab.id, n))}
            />
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Move ${tab.name} earlier`}
              disabled={definition.tabs[0]?.id === tab.id}
              onClick={() => edit(moveTab(definition, tab.id, -1))}
            >
              ← Earlier
            </Button>
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Move ${tab.name} later`}
              disabled={definition.tabs.at(-1)?.id === tab.id}
              onClick={() => edit(moveTab(definition, tab.id, 1))}
            >
              Later →
            </Button>
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Duplicate ${tab.name}`}
              aria-describedby={canAddTab(definition) ? undefined : "tabs-full"}
              disabled={!canAddTab(definition)}
              onClick={() => {
                const copied = duplicateTab(definition, tab.id);
                if (!copied) return;
                edit(copied.definition);
                setTabId(copied.id);
                // At the most tabs this button turns off under the focus: it goes to the page.
                requestAnimationFrame(() => modulesHeading.current?.focus());
              }}
            >
              Duplicate
            </Button>
            <ConfirmDialog
              title={`Remove the ${tab.name} tab?`}
              description="Its modules go with it when you save."
              trigger="Remove tab"
              confirm="Remove tab"
              disabled={definition.tabs.length <= 1}
              onConfirm={() => {
                const next = removeTab(definition, tab.id);
                edit(next);
                setTabId(next.tabs[0]?.id ?? "");
                // The dialog hands focus back to its trigger, which may now be disabled.
                requestAnimationFrame(() => modulesHeading.current?.focus());
              }}
            />
          </div>
        )}
        {locked || canAddTab(definition) ? null : (
          <p id="tabs-full" className="text-xs text-muted">
            {MAX_TABS} tabs is the most a report has. Remove one to add or duplicate another.
          </p>
        )}
      </div>

      {tab ? (
        <div
          data-builder-body
          className={cn(
            "grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start",
            // Room under the canvas for the phone's settings sheet.
            chosen && "max-lg:pb-[65vh]",
          )}
        >
          <section
            aria-labelledby="modules-heading"
            aria-busy={loading}
            className="flex min-w-0 flex-col gap-3"
          >
            <div className="flex flex-col gap-0.5">
              <h2
                id="modules-heading"
                ref={modulesHeading}
                tabIndex={-1}
                className="text-base font-semibold"
              >
                On {tab.name}
              </h2>
              <p className="text-xs text-muted">
                {preview
                  ? `On the brand's data: ${preview.days}`
                  : "Drawing the page on the brand's data…"}
                {preview && loading ? <span aria-hidden="true"> · updating…</span> : null}
              </p>
            </div>
            {error ? <Alert tone="warning">{error}</Alert> : null}
            {tab.modules.length === 0 ? (
              <p
                // A library tile can be let go here too.
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(LIBRARY_DRAG)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                }}
                onDrop={(e) => {
                  const item = e.dataTransfer.getData(LIBRARY_DRAG);
                  if (!isLibraryItem(item)) return;
                  e.preventDefault();
                  drop(item, 0, null);
                }}
                className={cn(
                  "rounded-md border border-dashed border-border-strong p-4 text-sm text-text-2",
                  // An outline, not a wider border, so nothing moves as the drag starts.
                  adding !== null && "border-action bg-action/10 outline-1 outline-action",
                )}
              >
                Nothing on this tab yet. Add key numbers, a chart, a table, targets or text from{" "}
                <span className="lg:hidden">the list below</span>
                <span className="max-lg:hidden">the panel</span>
                <span className="max-sm:hidden">, or drag one here</span>.
              </p>
            ) : (
              <div className={cn("transition-opacity", loading && preview && "opacity-70")}>
                <ReportCanvas
                  label={`Modules on ${tab.name}`}
                  modules={tab.modules}
                  preview={preview}
                  title={(m) =>
                    m.type === "column"
                      ? columnName(m, tab.modules)
                      : moduleTitle(m, metricLabel, dimensionLabel)
                  }
                  selected={chosen?.id ?? null}
                  editable={!locked}
                  onSelect={select}
                  onMove={(id, by) => edit(moveModule(definition, tab.id, id, by))}
                  onPlace={(id, before, into) =>
                    edit(placeModule(definition, tab.id, id, before, into))
                  }
                  onResize={(id, size) => edit(resizeModule(definition, tab.id, id, size))}
                  onDuplicate={(id) => {
                    const copy = duplicateModule(definition, tab.id, id);
                    if (!copy) return;
                    edit(copy.definition);
                    select(copy.id);
                  }}
                  noRoomToCopy={(id) => noRoomToCopy(definition, tab.id, id)}
                  adding={adding}
                  onAdd={drop}
                  onRemove={(id) => {
                    edit(removeModule(definition, tab.id, id));
                    setSelected(null);
                    modulesHeading.current?.focus();
                  }}
                />
              </div>
            )}
          </section>
          <aside
            data-builder-settings
            aria-labelledby="panel-heading"
            className={cn(
              "flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface p-4",
              "lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto",
              // On a phone the selected module's settings are a sheet over the foot of the screen.
              chosen &&
                "max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:max-h-[60vh] max-lg:overflow-y-auto max-lg:rounded-b-none max-lg:shadow-[0_-8px_24px_rgb(0_0_0/0.18)]",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                id="panel-heading"
                ref={panelHeading}
                tabIndex={-1}
                className="text-base font-semibold"
              >
                {chosen ? `${TYPE_LABELS[chosen.type]} settings` : "Add to the page"}
              </h2>
              {chosen ? (
                <Button size="sm" variant="secondary" onClick={() => deselect(chosen.id)}>
                  Done
                </Button>
              ) : null}
            </div>
            {chosen ? (
              <ModuleEditor
                key={chosen.id}
                module={chosen}
                controls={definition.controls}
                metrics={metrics}
                dimensions={dimensions}
                engagements={engagements}
                columns={tab.modules
                  .filter((m) => m.type === "column")
                  .map((m) => ({ key: m.id, label: columnName(m, tab.modules) }))}
                onChange={(m) => edit(putModule(definition, tab.id, m))}
              />
            ) : (
              <>
                {locked ? (
                  <p className="text-sm text-text-2">
                    The modules come from the template, so they can&apos;t change here.
                  </p>
                ) : (
                  <ModuleLibrary
                    disabled={!canAddModule(definition, tab.id)}
                    items={[
                      ...MODULE_TYPES.map((t) => ({
                        item: t,
                        label: TYPE_LABELS[t],
                        help: TYPE_HELP[t],
                      })),
                      {
                        item: "section heading" as const,
                        label: "Section heading",
                        help: "A heading with an optional subtitle, to start a section such as Paid search.",
                      },
                    ]}
                    onAdd={add}
                    onDragStart={setAdding}
                    onDragEnd={() => setAdding(null)}
                  />
                )}
                <ControlsCard
                  definition={definition}
                  dimensions={dimensions}
                  edit={edit}
                  locked={locked}
                />
              </>
            )}
          </aside>
        </div>
      ) : null}
    </div>
  );
}

/** A module's title as the report shows it: its own, or one made from what it shows. */
export function moduleTitle(
  m: Module,
  metric: (key: string) => string,
  dimension: (key: string) => string,
): string {
  if (m.title) return m.title;
  switch (m.type) {
    case "column":
      return "Column";
    case "kpis":
      return m.metrics.map(metric).join(", ") || "Key numbers";
    case "scorecard":
      return m.metrics.map(metric).join(", ") || "Scorecard";
    case "chart":
      return m.metrics.length === 0
        ? "Chart"
        : `${m.metrics.map(metric).join(", ")}${m.breakdown ? ` by ${inSentence(dimension(m.breakdown))}` : ""}`;
    case "table":
      return m.metrics.length === 0
        ? "Table"
        : `${m.metrics.map(metric).join(", ")} by ${"breakdown" in m.rows ? inSentence(dimension(m.rows.breakdown)) : m.rows.period}`;
    case "targets":
      return "Targets";
    case "text":
      return (m.body ?? "").split("\n")[0]?.slice(0, 60) || "Text";
  }
}

/**
 * "Template updated, review changes" (ADR 0019, "Amendment: host templates"): a template's new
 * version is waiting beside the draft. Review lists what it would change; Use it puts it in the
 * draft, Keep mine leaves the draft as it is. Either way the report stops asking for that version.
 */
function TemplateUpdate({
  proposal,
  current,
  title,
  disabled,
  saving,
  startingValues,
  setStartingValues,
  unsaveable,
  onUse,
  onKeep,
}: {
  proposal: { version: number; definition: ReportDefinition };
  current: ReportDefinition;
  title: (m: Module) => string;
  disabled: boolean;
  /** A save is on its way. */
  saving: boolean;
  startingValues: "mine" | "template";
  setStartingValues: (v: "mine" | "template") => void;
  unsaveable: boolean;
  onUse: () => void;
  onKeep: () => void;
}) {
  const { changes, startingValues: starts } = proposalChanges(current, proposal.definition, title);
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border-strong bg-surface p-3 text-sm">
      <p>
        <span className="font-semibold">Template updated.</span> Its version {proposal.version} is
        waiting: review the changes, then use it or keep yours.
      </p>
      <Modal
        title="Template updated"
        description={`What version ${proposal.version} of the template would change in this report's draft. Readers see it only once you publish.`}
        className="flex flex-col gap-3"
        trigger={(open) => (
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            onClick={open}
            disabled={disabled}
            pending={saving}
          >
            Review changes
          </Button>
        )}
      >
        {(close) => (
          <>
            {changes.length > 0 ? (
              <ul className="list-disc pl-5 text-sm" aria-label="Changes">
                {changes.map((c, i) => (
                  // Two modules may share a title, so a line may repeat.
                  <li key={`${i}-${c}`}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-text-2">
                {starts.length > 0
                  ? "Only its starting values differ from this report's."
                  : "It matches this report's draft."}
              </p>
            )}
            {starts.length > 0 ? (
              <fieldset className="flex flex-col gap-1 text-sm">
                <legend className="mb-1 font-semibold">Starting values</legend>
                <p className="text-text-2">{starts.join(". ")}.</p>
                {(
                  [
                    ["mine", "Keep this report's"],
                    ["template", "Use the template's"],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value} className="flex min-h-10 items-center gap-2.5">
                    <input
                      type="radio"
                      name="starting-values"
                      value={value}
                      checked={startingValues === value}
                      onChange={() => setStartingValues(value)}
                      className="size-4 accent-action"
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
            ) : null}
            {unsaveable ? (
              <Alert tone="warning">
                Your latest changes can't be saved as they are, so they won't be in History. Using
                the template's version drops them.
              </Alert>
            ) : null}
            <ModalButtons onCancel={close}>
              <Button
                variant="secondary"
                disabled={disabled}
                pending={saving}
                onClick={() => {
                  onKeep();
                  close();
                }}
              >
                Keep mine
              </Button>
              <Button
                disabled={disabled}
                pending={saving}
                onClick={() => {
                  onUse();
                  close();
                }}
              >
                Use it
              </Button>
            </ModalButtons>
          </>
        )}
      </Modal>
    </div>
  );
}

/** The date range, the comparison, and the filters: each one's default and who may change it. */
function ControlsCard({
  definition,
  dimensions,
  edit,
  locked,
}: {
  definition: ReportDefinition;
  dimensions: readonly Choice[];
  edit: (d: ReportDefinition) => void;
  /** Only the starting values can change. */
  locked: boolean;
}) {
  const [adding, setAdding] = useState("");
  const range = definition.controls.find((c) => c.type === "date_range");
  const compare = definition.controls.find((c) => c.type === "compare");
  const filters = definition.controls.filter((c) => c.type === "filter");
  const free = dimensions.filter((d) => !filters.some((f) => f.dimension === d.key));
  const put = (c: Control) => edit(putControl(definition, c));
  return (
    <section
      aria-labelledby="controls-heading"
      className="flex flex-col gap-4 border-t border-border pt-4"
    >
      <h3 id="controls-heading" className="text-sm font-semibold">
        Controls
      </h3>
      <p className="text-sm text-text-2">
        {locked
          ? "Where the report starts for readers. The template sets which controls they can change."
          : "What readers can change above the report, here and on a share link. A locked control stays at the default you pick."}
      </p>
      {range ? (
        <div className="grid gap-2 sm:grid-cols-2 sm:items-end">
          <Field id="control-range" label="Dates">
            <Select
              id="control-range"
              value={typeof range.default === "string" ? range.default : ""}
              onChange={(e) => put({ ...range, default: e.target.value as RangePreset })}
            >
              {typeof range.default === "string" ? null : <option value="">Fixed dates</option>}
              {RANGE_PRESETS.map((p) => (
                <option key={p} value={p}>
                  {RANGE_LABELS[p]}
                </option>
              ))}
            </Select>
          </Field>
          {locked ? null : <Interactive control={range} put={put} what="the dates" />}
        </div>
      ) : null}
      {compare ? (
        <div className="grid gap-2 sm:grid-cols-2 sm:items-end">
          <Field id="control-compare" label="Compared with">
            <Select
              id="control-compare"
              value={compare.default}
              onChange={(e) => put({ ...compare, default: e.target.value as Compare })}
            >
              {COMPARES.map((c) => (
                <option key={c} value={c}>
                  {COMPARE_WORDS[c]}
                </option>
              ))}
            </Select>
          </Field>
          {locked ? null : <Interactive control={compare} put={put} what="the comparison" />}
        </div>
      ) : null}
      {filters.length > 0 ? (
        <ul className="flex flex-col divide-y divide-sunken" aria-label="Filters">
          {filters.map((f) => {
            const label =
              f.label ?? dimensions.find((d) => d.key === f.dimension)?.label ?? f.dimension;
            return (
              <li key={f.id} className="flex min-h-11 items-center gap-2 py-1 text-sm">
                <span className="mr-auto">
                  Filter by {inSentence(label)}
                  <span className="text-muted"> · readers pick values</span>
                </span>
                {locked ? null : (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove the ${inSentence(label)} filter`}
                    onClick={() => edit(removeControl(definition, f.id))}
                  >
                    Remove
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {!locked && free.length > 0 && filters.length < 5 ? (
        <div className="flex gap-2">
          <label htmlFor="control-add-filter" className="sr-only">
            Filter to add
          </label>
          <Select
            id="control-add-filter"
            className="flex-1"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
          >
            <option value="">Add a filter by…</option>
            {free.map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
          </Select>
          <Button
            variant="secondary"
            disabled={adding === ""}
            onClick={() => {
              edit(addFilterControl(definition, adding));
              setAdding("");
            }}
          >
            Add
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function Interactive({
  control,
  put,
  what,
}: {
  control: Control;
  put: (c: Control) => void;
  what: string;
}) {
  const id = `control-${control.id}-interactive`;
  return (
    <div className="flex min-h-10 items-center gap-2.5">
      <input
        type="checkbox"
        id={id}
        checked={control.interactive}
        onChange={(e) => put({ ...control, interactive: e.target.checked })}
        className="size-4 shrink-0 accent-action"
      />
      <label htmlFor={id} className="text-sm">
        Readers can change {what}
      </label>
    </div>
  );
}

function TabNameDialog({
  title,
  trigger,
  initial = "",
  onDone,
}: {
  title: string;
  trigger: string;
  initial?: string;
  onDone: (name: string) => void;
}) {
  const id = useId();
  return (
    <Modal
      title={title}
      trigger={(open) => (
        <Button size="sm" variant="secondary" onClick={open}>
          {trigger}
        </Button>
      )}
    >
      {(close) => (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const value = String(new FormData(e.currentTarget).get("name") ?? "").trim();
            if (value === "") return;
            onDone(value);
            close();
          }}
        >
          <Field id={`${id}-name`} label="Tab name">
            <Input
              id={`${id}-name`}
              name="name"
              required
              maxLength={120}
              defaultValue={initial}
              autoComplete="off"
            />
          </Field>
          <ModalButtons onCancel={close}>
            <Button type="submit">Done</Button>
          </ModalButtons>
        </form>
      )}
    </Modal>
  );
}

function ConfirmDialog({
  title,
  description,
  trigger,
  confirm,
  disabled,
  onConfirm,
}: {
  title: string;
  description: string;
  trigger: string;
  confirm: string;
  disabled: boolean;
  onConfirm: () => void;
}) {
  return (
    <Modal
      title={title}
      description={description}
      trigger={(open) => (
        <Button size="sm" variant="secondary" onClick={open} disabled={disabled}>
          {trigger}
        </Button>
      )}
    >
      {(close) => (
        <ModalButtons onCancel={close}>
          <Button
            variant="danger"
            onClick={() => {
              onConfirm();
              close();
            }}
          >
            {confirm}
          </Button>
        </ModalButtons>
      )}
    </Modal>
  );
}

/**
 * History: every kept save and publish of the report, newest first, each with Restore. Restoring
 * copies that entry into the draft; readers keep the published version until the next publish.
 */
function HistoryDialog({
  slug,
  brandId,
  reportId,
  unsaveable,
  disabled,
  saving,
  onRestore,
}: {
  slug: string;
  brandId: string;
  reportId: string;
  unsaveable: boolean;
  disabled: boolean;
  /** A save is on its way. */
  saving: boolean;
  onRestore: (entryId: string) => void;
}) {
  return (
    <Modal
      title="History"
      description="This report's saves and publishes, newest first. Restoring copies one into the draft; readers see it only after you publish."
      trigger={(open) => (
        <Button variant="secondary" onClick={open} disabled={disabled} pending={saving}>
          History
        </Button>
      )}
    >
      {(close) => (
        <HistoryList
          slug={slug}
          brandId={brandId}
          reportId={reportId}
          unsaveable={unsaveable}
          disabled={disabled}
          saving={saving}
          onRestore={(id) => {
            onRestore(id);
            close();
          }}
          close={close}
        />
      )}
    </Modal>
  );
}

function HistoryList({
  slug,
  brandId,
  reportId,
  unsaveable,
  disabled,
  saving,
  onRestore,
  close,
}: {
  slug: string;
  brandId: string;
  reportId: string;
  unsaveable: boolean;
  disabled: boolean;
  /** A save is on its way. */
  saving: boolean;
  onRestore: (entryId: string) => void;
  close: () => void;
}) {
  const [entries, setEntries] = useState<HistoryEntryView[] | null>(null);
  const [follows, setFollows] = useState<number | null>(null);
  // The draft is the latest entry that isn't a template's waiting proposal (ADR 0019).
  const draftId = entries?.find((e) => e.proposedVersion === null)?.id;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const form = new FormData();
    form.set("slug", slug);
    form.set("brandId", brandId);
    form.set("reportId", reportId);
    let live = true;
    reportHistoryAction(form).then(
      (answer) => {
        if (!live) return;
        if ("entries" in answer) {
          setEntries(answer.entries);
          setFollows(answer.follows);
        } else setError(answer.error);
      },
      () => {
        if (live) setError("The history couldn't be loaded. Try again.");
      },
    );
    return () => {
      live = false;
    };
  }, [slug, brandId, reportId]);
  return (
    <div className="flex flex-col gap-3">
      {unsaveable ? (
        <Alert tone="warning">
          Your latest changes can't be saved as they are, so they won't be in History. Restoring
          drops them.
        </Alert>
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {entries === null && !error ? (
        <p className="text-sm text-text-2" role="status">
          Loading…
        </p>
      ) : null}
      {entries ? (
        <ol
          aria-label="Saves and publishes"
          className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto"
        >
          {entries.map((e) => (
            <li key={e.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-text">
                  {historyLabel(e, follows)}
                  {e.id === draftId ? <Badge tone="neutral">Current draft</Badge> : null}
                </p>
                <p className="truncate text-sm text-text-2">{e.name}</p>
                <p className="text-xs text-muted">{historyWhen(e)}</p>
              </div>
              {e.id === draftId && !unsaveable ? null : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  pending={saving}
                  onClick={() => onRestore(e.id)}
                  aria-label={`Restore: ${historyLabel(e, follows)}, ${historyWhen(e)}`}
                >
                  Restore
                </Button>
              )}
            </li>
          ))}
        </ol>
      ) : null}
      <ModalButtons onCancel={close} cancelLabel="Close">
        {null}
      </ModalButtons>
    </div>
  );
}
