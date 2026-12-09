// How the Conversions page words a brand's conversion actions: labels, shares and whether the
// parts add up to the platform's own total. Pure, so it's tested without a database.
import type { ConversionActionLine, ConversionSource } from "@backcast/semantic";

/** Conversions arrive fractional, because Google attributes them fractionally. */
export function formatCount(value: string | number, locale?: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(Number(value));
}

const CATEGORY_WORDS: Readonly<Record<string, string>> = {
  DEFAULT: "Other",
  UNKNOWN: "Uncategorised",
  UNSPECIFIED: "Uncategorised",
  PHONE_CALL_LEAD: "Phone call lead",
  SUBSCRIBE_PAID: "Paid subscription",
};

/** Google's category enum as words: ADD_TO_CART is "Add to cart". */
export function categoryLabel(category: string): string {
  const known = CATEGORY_WORDS[category];
  if (known) return known;
  const words = category.toLowerCase().replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A category the platform left unset, worth flagging: nothing can count it by type. */
export const isUncategorised = (category: string) => categoryLabel(category) === "Uncategorised";

// Meta's source prefixes on one standard event: the pixel, the app, offline uploads, on-Meta
// checkouts, and `omni_`, Meta's deduplicated total across all of them.
const META_SOURCES: readonly [prefix: string, source: string][] = [
  ["omni_", "all sources"],
  ["offsite_conversion.fb_pixel_", "pixel"],
  ["app_custom_event.fb_mobile_", "app"],
  ["offline_conversion.", "offline"],
  ["onsite_web_app_", "on Meta"],
  ["onsite_web_", "on Meta"],
  ["onsite_app_", "on Meta"],
  ["onsite_conversion.", "on Meta"],
  ["web_in_store_", "in store"],
  ["web_app_in_store_", "in store"],
];
const META_CUSTOM = "offsite_conversion.custom.";
// One event, spelled differently by source.
const META_SAME: Readonly<Record<string, string>> = {
  initiate_checkout: "initiated_checkout",
  content_view: "view_content",
};

export interface MetaAction {
  /** The standard event every source's type of it shares, such as `purchase`; null for a custom one. */
  event: string | null;
  /** Where Meta saw it, in words, when the type says. */
  source: string | null;
  /** A custom conversion's id, when it's one. */
  customId: string | null;
}

/** What a Meta action type is: which standard event, seen where, or a custom conversion. */
export function metaAction(type: string): MetaAction {
  if (type.startsWith(META_CUSTOM)) {
    return { event: null, source: "pixel", customId: type.slice(META_CUSTOM.length) };
  }
  for (const [prefix, source] of META_SOURCES) {
    if (type.startsWith(prefix)) {
      const name = type.slice(prefix.length);
      return { event: META_SAME[name] ?? name, source, customId: null };
    }
  }
  return { event: META_SAME[type] ?? type, source: null, customId: null };
}

/** A Meta action type in words: "Purchase (all sources)", "Custom conversion 1234". */
export function metaActionLabel(type: string): string {
  const a = metaAction(type);
  if (a.customId !== null) return `Custom conversion ${a.customId}`;
  const words = (a.event ?? type).replaceAll(/[._]/g, " ");
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  return a.source ? `${label} (${a.source})` : label;
}

/** The action's name for people. Google's are the account's own; Meta's are its type codes. */
export function actionLabel(
  source: Pick<ConversionSource, "provider">,
  line: ConversionActionLine,
) {
  return source.provider === "meta-ads" && line.name === line.actionId
    ? metaActionLabel(line.actionId)
    : line.name;
}

/** A line's share of the source's total, 0 to 1; null for lines that don't add up, or no total. */
export function share(line: ConversionActionLine, source: ConversionSource): number | null {
  const total = Number(source.total.conversions);
  if (!line.addable || total === 0) return null;
  return Number(line.conversions) / total;
}

/** The addable lines' conversions and value per category, biggest first: what the total holds. */
export function byCategory(
  source: ConversionSource,
): { category: string; conversions: number; value: number | null }[] {
  const out = new Map<string, { conversions: number; value: number | null }>();
  for (const line of source.actions) {
    if (!line.addable) continue;
    const seen = out.get(line.category) ?? { conversions: 0, value: 0 };
    out.set(line.category, {
      conversions: seen.conversions + Number(line.conversions),
      value: seen.value === null || line.value === null ? null : seen.value + Number(line.value),
    });
  }
  return [...out]
    .map(([category, v]) => ({ category, ...v }))
    .sort((a, b) => b.conversions - a.conversions || a.category.localeCompare(b.category));
}

export interface Reconciliation {
  text: string;
  /** Whether the gap is big enough to change a decision, so the page flags it. */
  flagged: boolean;
}

/**
 * Whether Google's actions add up to its own conversions total, in words; null with no total
 * (Meta). The words test agreement at the precision the page prints, one decimal, so the page
 * never says the parts agree while showing two different numbers. Google's per-action counts
 * include secondary actions, which its total leaves out, so parts above the total are explained;
 * parts below it, by more than rounding between two of Google's reports, are flagged.
 */
export function reconciliation(
  source: ConversionSource,
  window: string,
  locale?: string,
): Reconciliation | null {
  if (!source.headline) return null;
  // Compared as printed, to one decimal, so the words never contradict the numbers shown.
  const tenth = (v: number) => Math.round(v * 10) / 10;
  const headline = tenth(Number(source.headline.conversions));
  const total = tenth(Number(source.total.conversions));
  const gap = tenth(total - headline);
  const n = (v: number) => formatCount(v, locale);
  if (gap === 0) {
    return {
      text: `Accounts for all ${n(headline)} Google Ads conversions in ${window}.`,
      flagged: false,
    };
  }
  const reports = `Google Ads reports ${n(headline)} conversions in ${window}, from the actions it counts as primary.`;
  if (gap > 0) {
    return {
      text: `${reports} Every action here adds up to ${n(total)}: the other ${n(gap)} are secondary actions, which Google lists by action but leaves out of its total.`,
      flagged: false,
    };
  }
  const tolerance = Math.max(1, headline * 0.005);
  return -gap <= tolerance
    ? {
        text: `${reports} These actions account for ${n(total)}. A gap that size is the usual disagreement between two of Google's own reports.`,
        flagged: false,
      }
    : {
        text: `${reports} These actions account for only ${n(total)}: ${n(-gap)} are unaccounted for.`,
        flagged: true,
      };
}
