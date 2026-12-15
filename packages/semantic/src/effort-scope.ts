/**
 * An effort's scope (ADR 0011, 0042): only the rows of the campaigns, sends and flows linked to
 * one or more efforts. Internal to the semantic layer: targets on efforts are measured through it,
 * and the query API has no effort filter.
 */
import type { EffortObjectType } from "@backcast/db";
import { sql } from "drizzle-orm";
import { effortObjectOf, type Binding } from "./bindings.ts";

/** One object linked to an effort: a platform's campaign, or a Klaviyo campaign or flow. */
export interface EffortLinkRef {
  connectionId: string;
  objectType: EffortObjectType;
  externalId: string;
}

/** The objects a query reads: every link of the efforts asked for. */
export interface EffortScope {
  links: readonly EffortLinkRef[];
}

/**
 * The dimension named when an input can't be cut to an effort (`not_by_dimension`): its rows
 * aren't any one campaign's, send's or flow's (a store's orders, a site's sessions).
 */
export const EFFORT_DIMENSION = "effort";

/** The connections an effort scope reads. */
export const scopeConnections = (scope: EffortScope): string[] => [
  ...new Set(scope.links.map((l) => l.connectionId)),
];

/**
 * A binding cut to the scope's links: its measure counts only their rows, while every row still
 * says its day was reported, so a day the platform reported with none of them is 0. Its re-cuts
 * are cut too, and one that can't be is dropped. Null when its rows aren't any object's.
 */
export function scopeBinding(b: Binding, scope: EffortScope): Binding | null {
  const object = effortObjectOf(b);
  if (!object) return null;
  const links = scope.links.filter((l) => l.objectType === object.type);
  const cut =
    links.length === 0
      ? sql`false`
      : sql`(${b.connectionId}, ${object.id}) in (${sql.join(
          links.map((l) => sql`(${l.connectionId}::uuid, ${l.externalId})`),
          sql`, `,
        )})`;
  const recuts = b.recuts?.flatMap((r) => scopeBinding(r, scope) ?? []);
  return {
    ...b,
    filter: b.filter ? sql`(${b.filter}) and ${cut}` : cut,
    ...(recuts ? { recuts } : {}),
  };
}
