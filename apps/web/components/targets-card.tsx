import { addDays, type TargetSummary, type TargetVersion } from "@backcast/goals";
import { Badge, Card, CardTitle } from "@backcast/ui";
import { removeTarget, shareTarget } from "../app/(app)/w/[slug]/c/[clientId]/targets/actions.ts";
import { formatSpan } from "../lib/goals.ts";
import { describeTarget, TARGET_CHOICES, targetValue } from "../lib/targets.ts";
import { GoalActionForm } from "./goal-action-form.tsx";
import { TargetForm } from "./target-form.tsx";
import { TargetValueForm } from "./target-value-form.tsx";

/**
 * The targets on an engagement or an effort, with the value in force today and each one's history.
 * An internal target says so wherever it shows. Owners and admins add, change, share and delete.
 */
export function TargetsCard({
  slug,
  clientId,
  owner,
  targets,
  history,
  editable,
  today,
  currency,
  locale,
}: {
  slug: string;
  clientId: string;
  owner: { engagementId: string } | { effortId: string };
  targets: TargetSummary[];
  history: ReadonlyMap<string, TargetVersion[]>;
  editable: boolean;
  today: string;
  currency: string;
  locale?: string | undefined;
}) {
  const fields = { slug, clientId };
  return (
    <Card className="flex flex-col gap-3">
      <CardTitle>Targets</CardTitle>
      {targets.length === 0 ? (
        <p className="text-sm text-text-2">No targets yet.</p>
      ) : (
        <ul aria-label="Targets" className="divide-y divide-sunken">
          {targets.map((t) => {
            const versions = history.get(t.id) ?? [];
            const titleId = `target-${t.id}-title`;
            return (
              <li key={t.id} className="flex flex-col gap-2 py-3" aria-labelledby={titleId}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span id={titleId} className="mr-1 text-sm font-medium">
                    {describeTarget(t, currency, locale)}
                  </span>
                  {t.visibility === "internal" ? (
                    <Badge>Internal</Badge>
                  ) : (
                    <Badge>Client sees it</Badge>
                  )}
                  {t.isPrimary ? <Badge>Primary</Badge> : null}
                  {t.reads === "efforts" ? <Badge>Its efforts only</Badge> : null}
                </div>
                <details className="text-[13px]">
                  <summary className="w-fit cursor-pointer py-0.5 text-action">
                    History<span className="sr-only">: {describeTarget(t, currency, locale)}</span>
                  </summary>
                  <ol className="flex flex-col gap-1 pt-2 text-text-2">
                    {versions.map((v) => (
                      <li key={v.validFrom}>
                        {targetValue(t.metricKey, v.value, currency, locale)}:{" "}
                        {formatSpan(v.validFrom, v.validTo ? addDays(v.validTo, -1) : null, locale)}
                      </li>
                    ))}
                  </ol>
                </details>
                {editable ? (
                  <details className="text-[13px]">
                    <summary className="w-fit cursor-pointer py-0.5 text-action">
                      Change<span className="sr-only">: {describeTarget(t, currency, locale)}</span>
                    </summary>
                    <div className="flex flex-col gap-4 pt-3">
                      <TargetValueForm
                        slug={slug}
                        clientId={clientId}
                        targetId={t.id}
                        today={today}
                      />
                      {t.visibility === "internal" ? (
                        <GoalActionForm
                          action={shareTarget}
                          fields={{ ...fields, targetId: t.id, visibility: "client" }}
                          submit="Show to the client"
                        >
                          <label className="flex items-start gap-2.5 text-sm">
                            <input
                              type="checkbox"
                              name="clientSees"
                              value="yes"
                              required
                              className="mt-0.5 size-5 shrink-0 accent-(--action)"
                            />
                            <span>
                              The client will see this target and its value in their reports.
                            </span>
                          </label>
                        </GoalActionForm>
                      ) : (
                        <GoalActionForm
                          action={shareTarget}
                          fields={{ ...fields, targetId: t.id, visibility: "internal" }}
                          submit="Make internal"
                        />
                      )}
                      <GoalActionForm
                        action={removeTarget}
                        fields={{ ...fields, targetId: t.id }}
                        submit="Delete target"
                        variant="danger"
                      >
                        <label className="flex items-start gap-2.5 text-sm">
                          <input
                            type="checkbox"
                            name="sure"
                            value="yes"
                            required
                            className="mt-0.5 size-5 shrink-0 accent-(--action)"
                          />
                          <span>Delete it and its history. This can&apos;t be undone.</span>
                        </label>
                      </GoalActionForm>
                    </div>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {editable ? (
        <details className="border-t border-sunken pt-3">
          <summary className="cursor-pointer text-sm font-semibold">Add a target</summary>
          <div className="pt-3">
            <TargetForm
              slug={slug}
              clientId={clientId}
              owner={owner}
              today={today}
              choices={TARGET_CHOICES}
            />
          </div>
        </details>
      ) : null}
    </Card>
  );
}
