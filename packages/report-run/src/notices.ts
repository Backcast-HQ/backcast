import type { QueryWarning } from "@backcast/core";
import { providerName } from "@backcast/semantic/provider-names";
import { dayText } from "./retention.ts";

/**
 * The query's warnings as plain sentences, one per cause: metrics that read the same missing
 * input share a sentence. `label` names a metric or input for people.
 */
export function warningNotices(
  warnings: readonly QueryWarning[],
  label: (key: string) => string,
  locale?: string,
): string[] {
  const unbound = new Map<string, string[]>(); // input -> metrics
  const notices: string[] = [];
  const seen = new Set<string>();
  const add = (text: string) => {
    if (!seen.has(text)) notices.push(text);
    seen.add(text);
  };
  for (const w of warnings) {
    switch (w.code) {
      case "unbound_metric": {
        const metrics = unbound.get(w.input) ?? [];
        if (!metrics.includes(w.metric)) metrics.push(w.metric);
        unbound.set(w.input, metrics);
        break;
      }
      case "attribution_overlap":
        add(
          `${label(w.metric)} adds up what each ad platform credits itself with, so a purchase more than one claims counts more than once.`,
        );
        break;
      case "missing_fx_rate":
        add(
          `Amounts in ${w.currency} have no exchange rate for some days, from ${w.date}, so totals that include them show no value.`,
        );
        break;
      case "custom_metric_mixed_sources":
        add(
          `${label(w.metric)} adds up ${listOf(w.connections.map((c) => c.name))}, which may count in different currencies or units.`,
        );
        break;
      case "not_by_dimension":
        // A platform the ad breakdown doesn't cover (ADR 0035): the others still split.
        if (w.platform) {
          add(
            `${label(w.metric)} by ${label(w.dimension)} leaves out ${providerName(w.platform)}, which doesn't report it.`,
          );
          break;
        }
        // Rows the breakdown has no place for (ADR 0047): store reviews name no product.
        if (w.left_out) {
          add(
            `${label(w.metric)} by ${label(w.dimension)} leaves out the rows where ${label(w.left_out.dimension)} is "${w.left_out.value}", which have no ${label(w.dimension)}.`,
          );
          break;
        }
        // A source's own breakdown (ADR 0032) is dotted; the others need campaigns (ADR 0014).
        add(
          w.dimension.includes(".")
            ? `${label(w.metric)} comes from a source that doesn't report ${label(w.dimension)}, so it can't be split or filtered by it and shows no value here.`
            : `${label(w.metric)} isn't read campaign by campaign, so it can't be split or filtered by ${label(w.dimension)} and shows no value here.`,
        );
        break;
      // A source's own picked fields (ADR 0044).
      case "overlapping_values":
        add(
          `${label(w.metric)} by ${label(w.dimension)} counts each one under every value it had, so the values add up to more than the whole and there's no total.`,
        );
        break;
      case "picked_dimension_missing_connection":
        add(
          `${w.connection.name} didn't pick ${label(w.dimension)}, so ${w.metric ? `its ${label(w.metric)}` : "its numbers"} ${w.metric ? "is" : "are"} left out of each value here. Pick the field on that account too.`,
        );
        break;
      case "picked_field_missing":
        add(
          `${w.connection.name} no longer has ${label(w.metric)} since ${dayText(w.missing_since.slice(0, 10), locale)}, so later days have no value from it.`,
        );
        break;
      case "not_by_period": {
        if (w.periods === undefined) {
          add(
            `${label(w.metric)} counts each person once per day, week or month, so it shows a value only for a whole day, a Monday-to-Sunday week or a calendar month.`,
          );
          break;
        }
        // Reach is stored per week or month (ADR 0035), organic reach per day, 7 or 28 days, or
        // month (ADR 0046), never added up.
        const order = ["day", "week", "days_28", "month"];
        const daily = w.periods.includes("day");
        const names = [...w.periods]
          .sort((a, b) => order.indexOf(a) - order.indexOf(b))
          .map((p) => (p === "days_28" ? "28 days" : p === "week" && daily ? "7 days" : p));
        const by =
          names.length === 1
            ? `each ${names[0]}`
            : `each ${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
        add(
          `${label(w.metric)} is reported by ${by} for one account or one campaign, and can't be added up across periods, campaigns or platforms, so it shows no value on rows that cover more.`,
        );
        break;
      }
      case "approximate_bound":
        add(
          `${label(w.metric)} is approximate: Google estimates the impressions it's out of, and on at least one day reported only that the share was under 10% (or the share lost over 90%), so this is a bound, not the share.`,
        );
        break;
      case "rounded_count":
        add(
          `${label(w.metric)} is approximate: ${listOf(w.providers.map(providerName))} rounds the count it reports.`,
        );
        break;
      case "same_orders_overlap":
        add(
          `${label(w.metric)} adds ${listOf(w.providers.map(providerName))} revenue for the same orders: every subscription charge is also a store order, so that money counts twice. Divide them instead to read the subscription share.`,
        );
        break;
      case "no_snapshot":
        add(
          `${label(w.metric)} needs the count of active subscriptions on the day before each period, and none was taken on ${dayText(w.date, locale)}: counts start the day the store was connected, so periods without one show no value.`,
        );
        break;
      case "data_retention":
        add(
          `Days before ${dayText(w.removed_before, locale)} were removed by the data retention setting (${w.months} months), so any period here that reaches back past it, compared ones included, counts only the days kept.`,
        );
        break;
      case "change_log_unavailable":
        add(
          w.fallback === "snapshot"
            ? `${providerName(w.provider)} campaign changes come from comparing each day's settings with the day before's, so each is marked on or before its day: this connection can't read the change log.`
            : `${providerName(w.provider)} campaign changes aren't shown: this connection can't read the change log. Reconnect it with a login that has access to the account's change history.`,
        );
        break;
      case "flags_truncated":
        add(
          `There were more flags than a chart shows, so only the latest ${w.kept.toLocaleString(locale)} are marked.`,
        );
        break;
    }
  }
  for (const [input, metrics] of unbound) {
    const names = metrics.map(label);
    const list = listOf(names);
    add(
      `${label(input)} can't be read from the warehouse yet, so ${list} ${names.length > 1 ? "show" : "shows"} no value.`,
    );
  }
  return notices;
}

/** Names as a list in a sentence: "a", "a and b", "a, b and c". */
export function listOf(names: readonly string[]): string {
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`
    : (names[0] ?? "");
}
