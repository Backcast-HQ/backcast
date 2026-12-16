/**
 * Feature flags: unfinished features ship behind one, off by default (AGENTS.md). Each is an
 * environment variable that turns its feature on when set to `on`.
 */

type Env = Record<string, string | undefined>;

/**
 * Sourced metric keys (ADR 0042): `<metric>@<source>`, such as `spend@meta-ads`, each read from
 * one source only. Off by default until ADR 0042's stack is built; bare keys answer as before.
 */
export const SOURCED_METRICS_SETTING = "BACKCAST_SOURCED_METRICS";

/** Whether sourced metric keys are on for this install. */
export function sourcedMetricsEnabled(env: Env = process.env): boolean {
  return env[SOURCED_METRICS_SETTING] === "on";
}

/**
 * Lookup tables (ADR 0043): names for any dimension's values, and fields that read any dimension.
 * On by default since ADR 0043's stack was built (the maintainer approved it on 2026-12-15); an
 * install can still turn them off with `off`.
 */
export const LOOKUP_TABLES_SETTING = "BACKCAST_LOOKUP_TABLES";

/** Whether lookup tables, and fields reading any dimension, are on for this install. */
export function lookupTablesEnabled(env: Env = process.env): boolean {
  return env[LOOKUP_TABLES_SETTING] !== "off";
}

/**
 * Custom metrics (ADR 0044, Decision 9): a team's own metrics, built by filtering and calculating
 * any metric, asked for as `metric.<key>@<source>`. On by default since Stack B of ADR 0044 was
 * built; an install can still turn them off with `off`. They read sourced keys, so they show and
 * answer only with BACKCAST_SOURCED_METRICS on too.
 */
export const CUSTOM_METRICS_SETTING = "BACKCAST_CUSTOM_METRICS";

/** Whether custom metrics are on for this install. */
export function customMetricsEnabled(env: Env = process.env): boolean {
  return env[CUSTOM_METRICS_SETTING] !== "off";
}

/**
 * Every source's own fields (ADR 0044, Stack A): fields a team picks beyond each connector's
 * standard ones, synced, landed and read by source. On by default since Stack A was built for GA4
 * and Google Ads; an install can still turn them off with `off`.
 */
export const SOURCE_FIELDS_SETTING = "BACKCAST_SOURCE_FIELDS";

/** Whether picked source fields are on for this install. */
export function sourceFieldsEnabled(env: Env = process.env): boolean {
  return env[SOURCE_FIELDS_SETTING] !== "off";
}
