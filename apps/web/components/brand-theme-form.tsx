"use client";

import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  accentNotes,
  deriveTheme,
  parseHex,
  type ThemeTokens,
} from "@backcast/branding";
import { Alert, Button, Input, useToast } from "@backcast/ui";
import { useActionState, useEffect, useState, type CSSProperties } from "react";
import type { BrandThemeState } from "../app/(app)/w/[slug]/b/[brandId]/settings/actions.ts";

type Action = (prev: BrandThemeState, form: FormData) => Promise<BrandThemeState>;

/** Spruce is Contour's own theme: choosing it clears the brand's accent. */
const DEFAULT = "default";
const CUSTOM = "custom";

function choiceFor(accent: string | null): string {
  const hex = accent ? parseHex(accent) : null;
  // Spruce's hex, however it was stored, is the default.
  if (!hex || hex === DEFAULT_ACCENT) return DEFAULT;
  return ACCENT_PRESETS.some((p) => p.hex === hex) ? hex : CUSTOM;
}

/** The tokens as inline custom properties, so a preview wears them whatever the page's theme. */
function tokenStyle(tokens: Readonly<ThemeTokens>): CSSProperties {
  return Object.fromEntries(Object.entries(tokens).map(([k, v]) => [`--${k}`, v])) as CSSProperties;
}

/**
 * A brand's accent color, for owners and admins (ADR 0029): one of the presets, or a custom color.
 * The preview shows what the derivation makes of it, light and dark, not the swatch as typed.
 */
export function BrandThemeForm({ action, accent }: { action: Action; accent: string | null }) {
  const [state, formAction, pending] = useActionState<BrandThemeState, FormData>(action, {});
  const toast = useToast();
  useEffect(() => {
    if (state.saved && !state.error) toast("Theme saved.");
  }, [state]);
  const [choice, setChoice] = useState(() => choiceFor(accent));
  const [custom, setCustom] = useState(() =>
    accent && choiceFor(accent) === CUSTOM ? accent : "#3b3f8f",
  );
  const customHex = parseHex(custom);
  // No preview while the custom color doesn't parse: it would show a theme that can't be saved.
  const seed = choice === DEFAULT ? DEFAULT_ACCENT : choice === CUSTOM ? customHex : choice;
  const theme = seed ? deriveTheme(seed) : null;
  // Marked invalid once the server refused it, or once the person has left the field.
  const [touched, setTouched] = useState(false);
  const refused = state.field === "custom" && !customHex;
  const invalid = refused || (touched && !customHex);
  const notes = choice === CUSTOM && customHex ? accentNotes(customHex) : null;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert" id="theme-error">
          {state.error}
        </Alert>
      ) : null}
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1.5 text-[13px] font-medium">Accent color</legend>
        <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
          {ACCENT_PRESETS.map((preset) => {
            const value = preset.hex === DEFAULT_ACCENT ? DEFAULT : preset.hex;
            return (
              <label key={preset.hex} className="flex min-h-10 items-center gap-2.5 py-1 text-sm">
                <input
                  type="radio"
                  name="choice"
                  value={value}
                  checked={choice === value}
                  onChange={() => setChoice(value)}
                  className="size-5 shrink-0 accent-(--action)"
                />
                <span
                  aria-hidden
                  className="size-5 shrink-0 rounded-full border border-border-strong"
                  style={{ background: preset.hex }}
                />
                <span>
                  {preset.name}
                  {value === DEFAULT ? <span className="text-muted"> (default)</span> : null}
                </span>
              </label>
            );
          })}
          <label className="flex min-h-10 items-center gap-2.5 py-1 text-sm">
            <input
              type="radio"
              name="choice"
              value={CUSTOM}
              checked={choice === CUSTOM}
              onChange={() => setChoice(CUSTOM)}
              className="size-5 shrink-0 accent-(--action)"
            />
            <span
              aria-hidden
              className="size-5 shrink-0 rounded-full border border-dashed border-border-strong"
              style={customHex ? { background: customHex } : undefined}
            />
            Custom
          </label>
        </div>
      </fieldset>
      {choice === CUSTOM ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="custom-accent" className="text-[13px] font-medium">
            Custom color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Pick a custom color"
              value={customHex ?? "#000000"}
              onChange={(e) => setCustom(e.target.value)}
              className="h-10 w-12 shrink-0 cursor-pointer rounded-md border border-border-strong bg-surface p-1"
            />
            <Input
              id="custom-accent"
              name="custom"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onBlur={() => setTouched(true)}
              placeholder="#3b3f8f"
              spellCheck={false}
              autoComplete="off"
              maxLength={7}
              className="tabular max-w-36"
              aria-invalid={invalid || undefined}
              aria-describedby={refused ? "custom-accent-help theme-error" : "custom-accent-help"}
            />
          </div>
          <span id="custom-accent-help" className="text-xs text-muted" aria-live="polite">
            {customHex ? "Six-digit hex, like #3b3f8f." : "Enter six-digit hex, like #3b3f8f."}
          </span>
        </div>
      ) : null}
      {notes?.nearTarget ? (
        <Alert tone="info">
          This color is close to the orange that marks targets, so targets will stand out less on
          this brand&apos;s charts.
        </Alert>
      ) : null}
      {notes?.gray ? (
        <Alert tone="info">
          This color is nearly gray, so the brand&apos;s pages will be gray.
        </Alert>
      ) : null}
      {theme ? <ThemePreview light={theme.light} dark={theme.dark} /> : null}
      <p className="text-xs text-muted">
        Buttons, links, the menu and charts on this brand&apos;s pages, reports and share links take
        this color, adjusted where needed so text stays readable in light and dark mode.
      </p>
      <Button
        type="submit"
        disabled={choice === CUSTOM && !customHex}
        pending={pending}
        className="w-full sm:w-auto sm:self-start"
      >
        {pending ? "Saving…" : "Save theme"}
      </Button>
    </form>
  );
}

const SERIES = ["viz-1", "viz-2", "viz-3", "viz-4", "viz-5", "viz-6"] as const;

/** The theme's button, link and chart colors on its own page color, in light and in dark. */
function ThemePreview({
  light,
  dark,
}: {
  light: Readonly<ThemeTokens>;
  dark: Readonly<ThemeTokens>;
}) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label="Preview" role="group">
      {(
        [
          ["Light", light],
          ["Dark", dark],
        ] as const
      ).map(([name, tokens]) => (
        <div
          key={name}
          style={tokenStyle(tokens)}
          className="flex flex-col gap-3 rounded-lg border border-border bg-canvas p-3 text-text"
        >
          <span className="label-mono">{name}</span>
          <div className="flex items-center gap-3">
            <span className="inline-flex h-8 items-center rounded-md bg-action px-3 text-xs font-medium text-action-text">
              Button
            </span>
            <span className="text-sm text-action underline underline-offset-2">Link</span>
          </div>
          <div className="flex h-10 items-end gap-1.5" aria-hidden>
            {SERIES.map((s, i) => (
              <span
                key={s}
                className="w-full rounded-sm"
                style={{ background: `var(--${s})`, height: `${100 - i * 12}%` }}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
