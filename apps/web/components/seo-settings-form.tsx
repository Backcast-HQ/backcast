"use client";

import { Alert, Button, Field, Select } from "@backcast/ui";
import {
  saveSeoSettingsAction,
  type SeoSettingsState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/[connectionId]/seo/actions.ts";
import { useFormAction } from "../lib/use-action.ts";

/**
 * A Semrush connection's market and the brand's competitor domains, with what reading them costs.
 * A plain form, so it works without JavaScript. Domains are shown as text, never markup.
 */
export function SeoSettingsForm({
  slug,
  brandId,
  connectionId,
  markets,
  market,
  competitors,
  estimate,
}: {
  slug: string;
  brandId: string;
  connectionId: string;
  markets: readonly { code: string; region: string }[];
  market: string;
  /** The brand's saved competitors, one per line. */
  competitors: string;
  /** What the connection costs to read, in words. */
  estimate: string;
}) {
  const { state, pending, form } = useFormAction<SeoSettingsState>(saveSeoSettingsAction, {
    moved: "SEO settings saved.",
  });
  const id = `seo-${connectionId}`;
  return (
    <form {...form} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="connectionId" value={connectionId} />
      <Field
        id={`${id}-market`}
        label="Market"
        help="The Semrush database the domain's monthly figures are read from. Changing it reads their history again."
      >
        <Select
          id={`${id}-market`}
          name="market"
          defaultValue={market}
          aria-describedby={`${id}-market-help`}
        >
          {markets.map((m) => (
            <option key={m.code} value={m.code}>
              {m.region} ({m.code})
            </option>
          ))}
        </Select>
      </Field>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-competitors`} className="text-[13px] font-medium">
          Competitors
        </label>
        <textarea
          id={`${id}-competitors`}
          name="competitors"
          rows={5}
          spellCheck={false}
          defaultValue={state.competitors ?? competitors}
          aria-describedby={`${id}-competitors-help`}
          className="w-full rounded-md border border-border-strong bg-surface p-2 font-mono text-sm focus-visible:border-focus focus-visible:outline-none"
          placeholder={"competitor.example\nanother.example"}
        />
        <span id={`${id}-competitors-help`} className="text-xs text-muted">
          Up to 10 domains, one per line, saved on the brand: every SEO connection of the brand
          reads them beside its own domain. Adding one reads its last 12 months.
        </span>
      </div>
      <Alert tone="info">
        <strong className="font-semibold">Semrush API units.</strong> {estimate}
      </Alert>
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <div>
        <Button type="submit" pending={pending}>
          {pending ? "Saving…" : "Save SEO settings"}
        </Button>
      </div>
    </form>
  );
}
