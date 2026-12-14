// The rows of the Apps page's table: one per platform, its connectors under it, and a word on where
// it stands. A platform with an app kind (Google, Meta…) is one row for all the connectors that
// sign in through it; a connector with no app (HubSpot, Choozle, CSV) is a row of its own. No
// database here, so the browser can share it.
import type { PlatformAppKind } from "@backcast/db";
import { APP_MODELS, type ConnectorAppModels } from "./app-models.ts";
import { APP_KINDS, KIND_ORDER } from "./platform-app-forms.ts";

export interface AppsRow {
  /** The app kind, or the connector's provider id where there's no app. Unique on the page. */
  id: string;
  name: string;
  /** The kind of app its connectors sign in through, if any. */
  app?: PlatformAppKind;
  /** The connectors it covers, by name order. */
  connectors: readonly ConnectorAppModels[];
}

/** Every platform, by name, as the Apps page lists them. */
export function appsRows(): AppsRow[] {
  const withApp = KIND_ORDER.map((kind): AppsRow => ({
    id: kind,
    name: APP_KINDS[kind].title,
    app: kind,
    connectors: APP_MODELS.filter((c) => c.models.some((m) => m.app === kind)),
  }));
  const covered = new Set(withApp.flatMap((r) => r.connectors.map((c) => c.provider)));
  const without = APP_MODELS.filter((c) => !covered.has(c.provider)).map((c): AppsRow => ({
    id: c.provider,
    name: c.name,
    connectors: [c],
  }));
  return [...withApp, ...without].sort((a, b) => a.name.localeCompare(b.name, "en"));
}

export interface AppsRowStatus {
  label: string;
  tone: "success" | "info" | "neutral";
}

/**
 * Where a platform stands: how many apps it has, whether this server's own Google client stands in
 * for none, or that it needs no app at all.
 */
export function appsRowStatus(
  row: AppsRow,
  appCount: number,
  serverGoogleClient: boolean,
): AppsRowStatus {
  if (!row.app) return { label: "Not needed", tone: "neutral" };
  if (appCount > 0) {
    return { label: appCount === 1 ? "1 app set up" : `${appCount} apps set up`, tone: "success" };
  }
  if (row.app === "google" && serverGoogleClient) {
    return { label: "Server's client", tone: "info" };
  }
  return { label: "No app yet", tone: "neutral" };
}

/** The row's line under its name: the connectors it covers, each hidden one said to be. */
export function appsRowDetail(row: AppsRow, hidden: ReadonlySet<string>): string {
  const names = row.connectors.map((c) => (hidden.has(c.provider) ? `${c.name} (hidden)` : c.name));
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
