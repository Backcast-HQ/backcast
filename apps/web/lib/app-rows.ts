// The rows of the Integrations page's table: one per platform, its connectors under it, and a word
// on where it stands. A platform with an app kind (Google, Meta…) is one row for all the connectors
// that sign in through it; a connector with no app (HubSpot, Choozle, CSV) is a row of its own, and so
// is a platform with no API to read yet (Attentive, Postscript). No database here, so the browser
// can share it.
import type { PlatformAppKind } from "@backcast/db";
import {
  APP_MODELS,
  NO_API_YET,
  type ConnectorAppModels,
  type PlatformWithoutApi,
} from "./app-models.ts";
import { isBeta } from "./connector-beta.ts";
import { APP_KINDS, KIND_ORDER } from "./platform-app-forms.ts";

export interface AppsRow {
  /** The app kind, or the connector's provider id where there's no app. Unique on the page. */
  id: string;
  name: string;
  /** The kind of app its connectors sign in through, if any. */
  app?: PlatformAppKind;
  /** The connectors it covers, by name order. */
  connectors: readonly ConnectorAppModels[];
  /**
   * Whose tile the row shows (`PlatformTile`): its one connector's provider, or the app kind when
   * it covers several (Google's is a neutral "G").
   */
  tile: string;
  /** A platform with no API to read yet: why, and its issue. It has no connectors. */
  noApi?: PlatformWithoutApi;
}

/** Every platform, by name, as the Integrations page lists them. */
export function appsRows(): AppsRow[] {
  const withApp = KIND_ORDER.map((kind): AppsRow => {
    const connectors = APP_MODELS.filter((c) => c.models.some((m) => m.app === kind));
    const [only] = connectors;
    return {
      id: kind,
      name: APP_KINDS[kind].title,
      app: kind,
      connectors,
      tile: connectors.length === 1 && only ? only.provider : kind,
    };
  });
  const covered = new Set(withApp.flatMap((r) => r.connectors.map((c) => c.provider)));
  const without = APP_MODELS.filter((c) => !covered.has(c.provider)).map((c): AppsRow => ({
    id: c.provider,
    name: c.name,
    connectors: [c],
    tile: c.provider,
  }));
  const noApi = NO_API_YET.map((p): AppsRow => ({
    id: p.id,
    name: p.name,
    connectors: [],
    tile: p.id,
    noApi: p,
  }));
  return [...withApp, ...without, ...noApi].sort((a, b) => a.name.localeCompare(b.name, "en"));
}

export interface AppsRowStatus {
  label: string;
  tone: "success" | "info" | "warning" | "neutral";
}

/** The workspace's logins for a row's connectors: how many, and how many need reconnecting. */
export interface LoginTally {
  total: number;
  reauth: number;
}

/** Tallies the logins of the row's connectors, from the workspace's logins of every provider. */
export function loginTally(
  row: AppsRow,
  logins: readonly { provider: string; status: string }[],
): LoginTally {
  const mine = logins.filter((l) => row.connectors.some((c) => c.provider === l.provider));
  return { total: mine.length, reauth: mine.filter((l) => l.status !== "ok").length };
}

/**
 * A row whose only way in is named per brand, a file's link (CSV) or a request (HTTP request):
 * nothing is set up for the workspace.
 */
export function linkOnly(row: AppsRow): boolean {
  return (
    !row.app && !row.noApi && row.connectors.every((c) => c.models.every((m) => m.kind === "link"))
  );
}

/**
 * The connectors whose logins are pasted once on Integrations and mapped to brands from there:
 * those with no app, reached by a key or token (Choozle, HubSpot). A platform with an app is
 * signed in to; a file's link is added per brand.
 */
export function pasteLoginProviders(): string[] {
  return appsRows()
    .filter((r) => !r.app && !linkOnly(r))
    .flatMap((r) => r.connectors.map((c) => c.provider));
}

/**
 * Where a platform stands, by what it takes. A platform with an app: how many apps it has, or that
 * this server's own Google client stands in for none. One with a pasted key or token and no app
 * (Choozle, HubSpot): the workspace's logins for it, and how many need reconnecting. One that reads
 * a file's link (CSV): that it's added per brand, by its link. One with no API to read yet
 * (Attentive, Postscript): just that.
 */
export function appsRowStatus(
  row: AppsRow,
  state: { apps: number; serverGoogleClient: boolean; logins: LoginTally },
): AppsRowStatus {
  if (row.noApi) return { label: "No API yet", tone: "neutral" };
  if (row.app) {
    const { apps } = state;
    if (apps > 0) {
      return { label: apps === 1 ? "1 app set up" : `${apps} apps set up`, tone: "success" };
    }
    if (row.app === "google" && state.serverGoogleClient) {
      return { label: "Server's client", tone: "info" };
    }
    return { label: "No app yet", tone: "neutral" };
  }
  if (linkOnly(row)) {
    const requests = row.connectors.every((c) => c.provider === "http");
    return { label: requests ? "Request per brand" : "File link per brand", tone: "neutral" };
  }
  const { total, reauth } = state.logins;
  if (total === 0) return { label: "No login yet", tone: "neutral" };
  if (reauth > 0) {
    return {
      label: reauth === 1 ? "1 needs reconnecting" : `${reauth} need reconnecting`,
      tone: "warning",
    };
  }
  return { label: total === 1 ? "1 login" : `${total} logins`, tone: "success" };
}

/**
 * The connectors whose platform app needs a product beyond what the platform's other connectors
 * need (ADR 0052, section 6), with no working login yet to show one of the workspace's apps has
 * it: Integrations says what they need until one does.
 */
export function needingApp(logins: readonly { provider: string; status: string }[]): Set<string> {
  return new Set(
    APP_MODELS.filter(
      (c) => c.needs && !logins.some((l) => l.provider === c.provider && l.status === "ok"),
    ).map((c) => c.provider),
  );
}

/**
 * The row's line under its name: the connectors it covers, each one in beta, hidden or needing a
 * product on its app said to be, or what a platform with no API yet would be read for.
 */
export function appsRowDetail(
  row: AppsRow,
  hidden: ReadonlySet<string>,
  needing: ReadonlySet<string> = new Set(),
): string {
  if (row.noApi) return `For ${row.noApi.reads}, once there's an API`;
  const names = row.connectors.map((c) => {
    const notes = [
      isBeta(c.provider) ? "beta" : "",
      hidden.has(c.provider) ? "hidden" : "",
      needing.has(c.provider) && c.needs ? `needs ${c.needs.product}` : "",
    ];
    const said = notes.filter(Boolean).join(", ");
    return said ? `${c.name} (${said})` : c.name;
  });
  return `For ${names.join(", ")}`;
}

/**
 * What a connector's switch says under it: whether "Add a connection" offers it and, when it's
 * hidden, that the connections already made with it carry on.
 */
export function visibilityNote(shown: boolean, connections: number): string {
  const its = connections === 1 ? "its 1 connection" : `its ${connections} connections`;
  if (shown) {
    return connections === 0
      ? "Offered when adding a connection."
      : `Offered when adding a connection. Hiding it leaves ${its} syncing and showing everywhere.`;
  }
  if (connections === 0) return "Hidden from Add a connection.";
  const keep = connections === 1 ? "keeps" : "keep";
  return `Hidden from Add a connection. ${its.charAt(0).toUpperCase()}${its.slice(1)} ${keep} syncing and showing everywhere.`;
}
