import { loadFloors, retentionSettings } from "@backcast/core";

/**
 * The first day each load may write under the retention settings, now (ADR 0025): see
 * loadFloors. Loads work it out when they run, under their writer's shared retention lock, so a
 * month the daily job has dropped is never made again, and a wh month raw can't refill is never
 * cleared.
 */
export function floorsNow(): ReturnType<typeof loadFloors> {
  return loadFloors(retentionSettings());
}
