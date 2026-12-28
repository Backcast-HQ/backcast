"use client";

import { cn, PendingButton } from "@backcast/ui";
import { useId, type ReactNode } from "react";
import type { ThumbKind, Thumbnail } from "../../lib/report-thumbnail.ts";

/** A card in the gallery: a starter, Blank, All starters, or a saved or host template. */
export interface GalleryChoice {
  /** What the form sends as `start`. */
  key: string;
  name: string;
  description: string;
  /** For a starter: the metrics it shows, by label. */
  metrics?: string | undefined;
  /** Why the brand can't fill it yet, when it can't. */
  missing?: string | undefined;
  /** For a template beyond the built-in starters: the section it's listed under. */
  source?: string | undefined;
  thumbnail: Thumbnail;
}

/** The key of the card a submit came from, or null when it came from elsewhere. */
export function submitted(e: Event): string | null {
  const by = (e as SubmitEvent).submitter;
  return by instanceof HTMLButtonElement && by.name === "start" ? by.value : null;
}

// Each module type's mark, drawn on the Contour icons' 24 grid.
const GLYPH: Record<ThumbKind, string> = {
  // "12": a number.
  kpis: "M5 7.5 8.5 5v14M13 8.5a3.5 3.5 0 0 1 7 0c0 3.5-7 6-7 10.5h7",
  line: "M3 18l5-6 4 3 9-9",
  area: "M3 19V13l5-5 4 3 9-6v14z",
  bar: "M6 20v-8M12 20V5M18 20v-11",
  // Bars with a line across them.
  combo: "M6 20v-6M12 20v-9M18 20v-5M3 11l6-4 6 3 6-5",
  donut: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M12 3v5M16 12h5",
  funnel: "M3 5h18M6 10h12M9 15h6M11 20h2",
  table: "M4 5h16v14H4zM4 10h16M4 15h16M10 5v14",
  pivot: "M4 5h16v14H4zM4 10h16M4 15h16M9 5v14M14 5v14",
  targets:
    "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M7.5 12a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0",
  text: "M5 7h14M5 12h14M5 17h9",
  other: "M5 5h14v14H5z",
};

/** A module type's mark, as the template thumbnails draw it. Decorative. */
export function ModuleGlyph({
  kind,
  size = 12,
  className,
}: {
  kind: ThumbKind;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d={GLYPH[kind]} />
    </svg>
  );
}

/**
 * A template's first page drawn small: each module a block on the 12-column grid at its width and
 * height, marked with its type. Decorative: the card's words say what it is.
 */
export function TemplateThumbnail({ thumbnail }: { thumbnail: Thumbnail }) {
  return (
    <span
      aria-hidden="true"
      className="block h-28 overflow-hidden rounded-md border border-border bg-sunken p-1.5"
    >
      {thumbnail.blocks.length === 0 ? (
        <span className="flex h-full items-center justify-center rounded-[3px] border border-dashed border-border-strong text-xs text-muted">
          Empty page
        </span>
      ) : (
        <span className="grid auto-rows-[18px] grid-cols-12 gap-[3px]">
          {thumbnail.blocks.map((b, i) => (
            <span
              key={i}
              style={{ gridColumn: `span ${b.span} / span ${b.span}`, gridRow: `span ${b.rows}` }}
              className={cn(
                "flex items-center justify-center rounded-[3px] border border-border bg-surface",
                b.kind === "targets" ? "text-target" : "text-[var(--chart-line)]",
              )}
            >
              <ModuleGlyph kind={b.kind} />
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

/**
 * Template cards, each a submit button sending `start` with its key: one click makes the report
 * or the tab. Built-in choices come first, then each source's templates under its name.
 */
export function TemplateGallery({
  choices,
  builtIn,
  pending = false,
  chosen = null,
  verb = "",
}: {
  choices: readonly GalleryChoice[];
  /** The heading over the choices without a source. */
  builtIn: string;
  /** A card was sent and its answer is on its way: every card waits. */
  pending?: boolean;
  /** The card sent, while it's on its way. */
  chosen?: string | null;
  /** What that card says meanwhile: "Making report…". */
  verb?: string;
}) {
  const sections = [
    { name: builtIn, list: choices.filter((c) => !c.source) },
    ...[...new Set(choices.flatMap((c) => (c.source ? [c.source] : [])))].map((source) => ({
      name: source,
      list: choices.filter((c) => c.source === source),
    })),
  ].filter((s) => s.list.length > 0);
  return (
    <div className="flex flex-col gap-5">
      {sections.map((s) => (
        <GallerySection key={s.name} name={s.name}>
          {s.list.map((c) => (
            <TemplateCard
              key={c.key}
              choice={c}
              pending={pending}
              sending={pending && chosen === c.key}
              verb={verb}
            />
          ))}
        </GallerySection>
      ))}
    </div>
  );
}

function GallerySection({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  return (
    <section role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-[13px] font-medium">
        {name}
      </h3>
      <ul className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">{children}</ul>
    </section>
  );
}

function TemplateCard({
  choice: c,
  pending,
  sending,
  verb,
}: {
  choice: GalleryChoice;
  pending: boolean;
  sending: boolean;
  verb: string;
}) {
  const id = useId();
  const pages = c.thumbnail.pages;
  return (
    // The button is the card's name, and its ::after covers the whole card, so a click anywhere on
    // it sends: the button's name is just the card's name, and the rest is its description.
    <li
      className={cn(
        "relative flex flex-col gap-2 rounded-lg border border-border bg-surface p-2.5",
        !pending && "hover:border-border-strong hover:bg-secondary-hover",
        "has-[button:focus-visible]:border-focus has-[button:focus-visible]:shadow-[0_0_0_3px_var(--secondary-hover-border)]",
        // Forced colors drop the shadow and repaint borders: an outline still shows focus there.
        "has-[button:focus-visible]:outline-2 has-[button:focus-visible]:outline-transparent",
        sending && "border-focus",
      )}
    >
      <TemplateThumbnail thumbnail={c.thumbnail} />
      <div className="flex flex-col gap-0.5">
        <PendingButton
          type="submit"
          name="start"
          value={c.key}
          pending={pending}
          aria-describedby={`${id}-help`}
          className="text-left text-sm font-medium text-text after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none aria-disabled:cursor-default"
        >
          {sending ? verb : c.name}
        </PendingButton>
        <p id={`${id}-help`} className="flex flex-col gap-0.5 text-xs text-muted">
          <span>{c.description}</span>
          {pages > 1 ? <span>{pages} tabs</span> : null}
          {c.metrics ? <span>Shows {c.metrics}.</span> : null}
          {c.missing ? <span className="text-warning-text">{c.missing}</span> : null}
        </p>
      </div>
    </li>
  );
}
