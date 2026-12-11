"use client";

import {
  checkDefinition,
  COMPARES,
  MODULE_TYPES,
  RANGE_LABELS,
  RANGE_PRESETS,
  type Compare,
  type Control,
  type Module,
  type ModuleType,
  type RangePreset,
  type ReportDefinition,
  type StarterTab,
  type Width,
} from "@backcast/reporting";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardTitle,
  cn,
  Field,
  Icon,
  Input,
  Modal,
  ModalButtons,
  Select,
} from "@backcast/ui";
import Link from "next/link";
import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react";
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
import { proposalChanges } from "../../lib/report-proposal.ts";
import { addTemplateTab } from "../../lib/report-templates.ts";
import { SaveTemplateButton } from "./template-dialogs.tsx";
import {
  addFilterControl,
  addStarterTab,
  addTab,
  blankModule,
  canAddModule,
  canAddTab,
  idsIn,
  mintId,
  moveModule,
  moveTab,
  placeModule,
  putControl,
  putModule,
  removeControl,
  removeModule,
  removeTab,
  renameTab,
} from "../../lib/report-edit.ts";
import {
  COMPARE_WORDS,
  ModuleEditor,
  TYPE_HELP,
  TYPE_LABELS,
  type Choice,
  type MetricOption,
} from "./module-editor.tsx";

const WIDTH_WORDS: Record<Width, string> = {
  full: "Full width",
  two_thirds: "Two thirds",
  half: "Half width",
  third: "A third",
  quarter: "A quarter",
  sixth: "A sixth",
};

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
  metrics,
  dimensions,
  engagements,
  starters = [],
  templates = [],
  locked: firstLocked = false,
  linked: firstLinked = false,
  proposal: firstProposal = null,
  canDetach = false,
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
  metrics: readonly MetricOption[];
  dimensions: readonly Choice[];
  engagements: readonly Choice[];
  /** Each starter's tab for this brand, for Add tab. */
  starters?: readonly { key: string; name: string; tab: StarterTab }[];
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
  /** The brand's Dashboard: it can be reset to the core's starter. */
  dashboard?: boolean;
  /** Saved pages beyond the starters (the workspace's own), for Add tab, each under its source. */
  templates?: readonly {
    key: string;
    name: string;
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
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
          <Button onClick={() => save()} disabled={saving || stopped}>
            {saving ? "Saving…" : "Save"}
          </Button>
          <Button
            variant="secondary"
            onClick={publish}
            disabled={saving || dirty || stopped}
            aria-describedby="report-published"
          >
            Publish
          </Button>
          <HistoryDialog
            slug={slug}
            brandId={brandId}
            reportId={reportId}
            unsaveable={unsaveable}
            disabled={saving || stopped}
            onRestore={(entryId) =>
              change(restoreReportAction, "Restored to the draft. Publish to show readers.", {
                entryId,
              })
            }
          />
          {tab ? (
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
                <Button variant="secondary" onClick={open} disabled={saving || stopped}>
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
                      disabled={saving || stopped}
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
                <Button variant="secondary" onClick={open} disabled={saving || stopped}>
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
                      disabled={saving || stopped}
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
        {published === null
          ? "Not published yet: only your team can see this report. Changes save to the draft as you go; Publish to share it."
          : `Readers see version ${published}. Changes save to the draft as you go; Publish to show them.`}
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
                  disabled={saving || stopped}
                >
                  Detach
                </Button>
              )}
            >
              {(close) => (
                <ModalButtons onCancel={close}>
                  <Button
                    variant="danger"
                    disabled={saving || stopped}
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
          disabled={saving || stopped}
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

      <ControlsCard definition={definition} dimensions={dimensions} edit={edit} locked={locked} />

      <Card className="flex flex-col gap-3">
        <CardTitle>Tabs</CardTitle>
        <div role="group" aria-label="Tabs" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {definition.tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.id === tab?.id}
              onClick={() => setTabId(t.id)}
              className={cn(
                "h-10 shrink-0 rounded-md px-3 text-sm whitespace-nowrap",
                t.id === tab?.id
                  ? "bg-action text-action-text font-semibold"
                  : "border border-border-strong bg-surface text-text hover:bg-secondary-hover",
              )}
            >
              {t.name}
            </button>
          ))}
        </div>
        {locked ? null : (
          <div className="flex flex-wrap gap-2">
            <TabNameDialog
              title="Add a tab"
              trigger="Add tab"
              disabled={!canAddTab(definition)}
              starters={[...starters, ...templates]}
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
            {tab ? (
              <>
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
              </>
            ) : null}
          </div>
        )}
      </Card>

      {tab ? (
        <section aria-labelledby="modules-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="modules-heading"
              ref={modulesHeading}
              tabIndex={-1}
              className="text-base font-semibold"
            >
              On {tab.name}
            </h2>
            {locked ? null : (
              <AddModuleDialog
                disabled={!canAddModule(definition, tab.id)}
                taken={idsIn(definition)}
                editor={(module, done, cancel) => (
                  <ModuleEditor
                    module={module}
                    controls={definition.controls}
                    metrics={metrics}
                    dimensions={dimensions}
                    engagements={engagements}
                    onCancel={cancel}
                    onDone={(m) => {
                      edit(putModule(definition, tab.id, m));
                      done();
                    }}
                  />
                )}
              />
            )}
          </div>
          {tab.modules.length === 0 ? (
            <p className="rounded-md border border-dashed border-border-strong p-4 text-sm text-text-2">
              Nothing on this tab yet. Add key numbers, a chart, a table, targets or text.
            </p>
          ) : (
            <ModuleList
              label={`Modules on ${tab.name}`}
              ids={tab.modules.map((m) => m.id)}
              draggable={!locked}
              onPlace={(id, before) => edit(placeModule(definition, tab.id, id, before))}
            >
              {tab.modules.map((m, i) => {
                const title = moduleTitle(m, metricLabel, dimensionLabel);
                return (
                  <li key={m.id} data-module={m.id}>
                    <Card className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      {locked ? null : (
                        <span
                          className="hidden shrink-0 cursor-grab text-muted sm:block"
                          title="Drag to reorder"
                          aria-hidden="true"
                          draggable
                          data-grip
                        >
                          <Icon name="grip" strokeWidth={2.5} />
                        </span>
                      )}
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-semibold" data-module-title>
                          {title}
                        </span>
                        <span className="text-xs text-muted">
                          {TYPE_LABELS[m.type]} · {WIDTH_WORDS[m.width ?? "full"]}
                          {m.height && m.height > 1 ? ` · ${m.height} rows tall` : null}
                        </span>
                      </div>
                      {locked ? null : (
                        <div className="flex flex-wrap gap-1">
                          <Modal
                            title={`Edit ${TYPE_LABELS[m.type].toLowerCase()}`}
                            trigger={(open) => (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={open}
                                aria-label={`Edit ${title}`}
                              >
                                Edit
                              </Button>
                            )}
                          >
                            {(close) => (
                              <ModuleEditor
                                module={m}
                                controls={definition.controls}
                                metrics={metrics}
                                dimensions={dimensions}
                                engagements={engagements}
                                onCancel={close}
                                onDone={(next) => {
                                  edit(putModule(definition, tab.id, next));
                                  close();
                                }}
                              />
                            )}
                          </Modal>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Move ${title} up`}
                            disabled={i === 0}
                            onClick={() => edit(moveModule(definition, tab.id, m.id, -1))}
                          >
                            Up
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Move ${title} down`}
                            disabled={i === tab.modules.length - 1}
                            onClick={() => edit(moveModule(definition, tab.id, m.id, 1))}
                          >
                            Down
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Remove ${title}`}
                            onClick={() => {
                              edit(removeModule(definition, tab.id, m.id));
                              modulesHeading.current?.focus();
                            }}
                          >
                            Remove
                          </Button>
                        </div>
                      )}
                    </Card>
                  </li>
                );
              })}
            </ModuleList>
          )}
        </section>
      ) : null}
    </div>
  );
}

/** The drag's data type: private, so a module dropped on a text field never types its id there. */
const MODULE_DRAG = "application/x-backcast-module";

/**
 * The open tab's modules, as an ordered list a pointer can reorder by dragging a card's grip (from
 * 640 px, where the grip shows): a line shows where it will land, and a drop places it there. Only
 * the grip starts a drag, so text and fields in a card, and the Edit dialog inside it, behave as
 * usual. Up and Down do the same from the keyboard and on a phone, so dragging is only a shortcut.
 */
function ModuleList({
  label,
  ids,
  draggable,
  onPlace,
  children,
}: {
  label: string;
  ids: string[];
  draggable: boolean;
  onPlace: (id: string, before: number) => void;
  children: React.ReactNode;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // The index the dragged module would land before; ids.length is after the last.
  const [before, setBefore] = useState<number | null>(null);
  /** Where a drop at this height lands: before the first card whose middle is below it. */
  const landing = (y: number) => {
    const items = list.current?.querySelectorAll<HTMLElement>(":scope > li[data-module]") ?? [];
    for (const [i, li] of [...items].entries()) {
      const box = li.getBoundingClientRect();
      if (y < box.top + box.height / 2) return i;
    }
    return items.length;
  };
  const from = dragging === null ? -1 : ids.indexOf(dragging);
  // Landing just before or after itself moves nothing, so no line says it would.
  const shown = before !== null && before !== from && before !== from + 1 ? before : null;
  const end = () => {
    setDragging(null);
    setBefore(null);
  };
  return (
    <>
      {draggable && ids.length > 1 ? (
        <p className="hidden text-xs text-muted sm:block">
          Drag a module by its grip to reorder it, or use Up and Down.
        </p>
      ) : null}
      <ol
        ref={list}
        className="flex flex-col gap-2"
        aria-label={label}
        onDragStart={(e) => {
          const grip = e.target instanceof Element ? e.target.closest("[data-grip]") : null;
          const li = grip?.closest<HTMLElement>("li[data-module]");
          const id = li?.dataset.module;
          if (!draggable || !li || !id) return;
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(MODULE_DRAG, id);
          // The whole card follows the pointer, not just the grip.
          const box = li.getBoundingClientRect();
          e.dataTransfer.setDragImage(li, e.clientX - box.left, e.clientY - box.top);
          setDragging(id);
        }}
        onDragOver={(e) => {
          if (dragging === null) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setBefore(landing(e.clientY));
        }}
        onDragLeave={(e) => {
          // Only when it's known to have left: some browsers give no relatedTarget between
          // children, and clearing then would flicker the line.
          const to = e.relatedTarget;
          if (to instanceof Node && !e.currentTarget.contains(to)) setBefore(null);
        }}
        onDrop={(e) => {
          if (dragging === null) return;
          e.preventDefault();
          onPlace(dragging, landing(e.clientY));
          end();
        }}
        onDragEnd={end}
      >
        {Children.map(children, (child, i) =>
          isValidElement<{ className?: string }>(child)
            ? cloneElement(child, {
                className: cn(
                  "relative",
                  ids[i] === dragging && "opacity-50",
                  // A line in the gap above, or below the last, where the module will land.
                  shown === i &&
                    "before:absolute before:inset-x-0 before:-top-1.5 before:h-0.5 before:rounded-full before:bg-action",
                  shown === ids.length &&
                    i === ids.length - 1 &&
                    "after:absolute after:inset-x-0 after:-bottom-1.5 after:h-0.5 after:rounded-full after:bg-action",
                ),
              })
            : child,
        )}
      </ol>
    </>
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
    case "kpis":
      return m.metrics.map(metric).join(", ") || "Key numbers";
    case "scorecard":
      return m.metrics.map(metric).join(", ") || "Scorecard";
    case "chart":
      return m.metrics.length === 0
        ? "Chart"
        : `${m.metrics.map(metric).join(", ")}${m.breakdown ? ` by ${dimension(m.breakdown).toLowerCase()}` : ""}`;
    case "table":
      return m.metrics.length === 0
        ? "Table"
        : `${m.metrics.map(metric).join(", ")} by ${"breakdown" in m.rows ? dimension(m.rows.breakdown).toLowerCase() : m.rows.period}`;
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
                onClick={() => {
                  onKeep();
                  close();
                }}
              >
                Keep mine
              </Button>
              <Button
                disabled={disabled}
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
    <Card className="flex flex-col gap-4">
      <CardTitle>Controls</CardTitle>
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
                  Filter by {label.toLowerCase()}
                  <span className="text-muted"> · readers pick values</span>
                </span>
                {locked ? null : (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove the ${label.toLowerCase()} filter`}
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
    </Card>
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
  disabled = false,
  starters,
  onDone,
}: {
  title: string;
  trigger: string;
  initial?: string;
  disabled?: boolean;
  /**
   * Offered as what the tab starts with: built-in starters, then templates under their source.
   * Absent, the dialog only names it.
   */
  starters?: readonly { key: string; name: string; source?: string }[];
  onDone: (name: string, starterKey?: string) => void;
}) {
  const id = useId();
  const offer = starters !== undefined && starters.length > 0;
  // Blank needs a name; a starter can lend its own.
  const [picked, setPicked] = useState("");
  return (
    <Modal
      title={title}
      onClosed={() => setPicked("")}
      trigger={(open) => (
        <Button size="sm" variant="secondary" onClick={open} disabled={disabled}>
          {trigger}
        </Button>
      )}
    >
      {(close) => (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const starterKey = String(form.get("start") ?? "");
            const picked = starters?.find((st) => st.key === starterKey);
            const value = String(form.get("name") ?? "").trim() || picked?.name || "";
            if (value === "") return;
            onDone(value, picked?.key);
            close();
          }}
        >
          {offer ? (
            <Field id={`${id}-start`} label="Start with">
              <Select
                id={`${id}-start`}
                name="start"
                value={picked}
                onChange={(e) => setPicked(e.target.value)}
              >
                <option value="">Blank</option>
                {starters
                  .filter((st) => !st.source)
                  .map((st) => (
                    <option key={st.key} value={st.key}>
                      {st.name} starter
                    </option>
                  ))}
                {[...new Set(starters.flatMap((st) => (st.source ? [st.source] : [])))].map(
                  (source) => (
                    <optgroup key={source} label={source}>
                      {starters
                        .filter((st) => st.source === source)
                        .map((st) => (
                          <option key={st.key} value={st.key}>
                            {st.name}
                          </option>
                        ))}
                    </optgroup>
                  ),
                )}
              </Select>
            </Field>
          ) : null}
          <Field
            id={`${id}-name`}
            label="Tab name"
            help={offer && picked !== "" ? "Leave it empty to use its name." : undefined}
          >
            <Input
              id={`${id}-name`}
              name="name"
              required={!offer || picked === ""}
              maxLength={120}
              defaultValue={initial}
              autoComplete="off"
              aria-describedby={offer && picked !== "" ? `${id}-name-help` : undefined}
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
  onRestore,
}: {
  slug: string;
  brandId: string;
  reportId: string;
  unsaveable: boolean;
  disabled: boolean;
  onRestore: (entryId: string) => void;
}) {
  return (
    <Modal
      title="History"
      description="This report's saves and publishes, newest first. Restoring copies one into the draft; readers see it only after you publish."
      trigger={(open) => (
        <Button variant="secondary" onClick={open} disabled={disabled}>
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
  onRestore,
  close,
}: {
  slug: string;
  brandId: string;
  reportId: string;
  unsaveable: boolean;
  disabled: boolean;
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

/** "Add module": pick a type, then fill in its settings, in one dialog. */
function AddModuleDialog({
  disabled,
  taken,
  editor,
}: {
  disabled: boolean;
  taken: ReadonlySet<string>;
  editor: (module: Module, done: () => void, cancel: () => void) => React.ReactNode;
}) {
  const [type, setType] = useState<ModuleType | null>(null);
  return (
    <Modal
      title={type ? `Add ${TYPE_LABELS[type].toLowerCase()}` : "Add a module"}
      onClosed={() => setType(null)}
      trigger={(open) => (
        <Button size="sm" onClick={open} disabled={disabled}>
          Add module
        </Button>
      )}
    >
      {(close) =>
        type ? (
          editor(blankModule(type, mintId(type, taken)), close, close)
        ) : (
          <div className="flex flex-col gap-2">
            <ul className="flex flex-col gap-2" aria-label="Module types">
              {MODULE_TYPES.map((t) => (
                <li key={t}>
                  <button
                    type="button"
                    onClick={() => setType(t)}
                    className="flex w-full flex-col items-start rounded-md border border-border-strong bg-surface px-3 py-2.5 text-left hover:bg-secondary-hover"
                  >
                    <span className="text-sm font-semibold">{TYPE_LABELS[t]}</span>
                    <span className="text-xs text-text-2">{TYPE_HELP[t]}</span>
                  </button>
                </li>
              ))}
            </ul>
            <ModalButtons onCancel={close}>{null}</ModalButtons>
          </div>
        )
      }
    </Modal>
  );
}
