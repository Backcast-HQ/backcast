// Which workspace a custom domain serves (ADR 0063), as a host's plugin says, checked and kept for a
// minute in this process. Whose site a request sees hangs on it, so what can't be told is refused
// and never taken for a host that isn't a custom one.
import { workspaceDomain } from "@backcast/core/hosts";
import { eq } from "drizzle-orm";
import { workspaces } from "./schema/tenancy.ts";
import type { TenantDatabase } from "./tenant.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** How long an answer is kept, yes or no. */
export const CUSTOM_HOST_ANSWER_MS = 60_000;
/** How much longer an answer stands in for a host that fails. */
export const CUSTOM_HOST_STALE_MS = 5 * 60_000;
/** How long after a failure before the plugin is asked about that host again. */
const RETRY_MS = 5_000;
/** Hosts kept: ones that match and ones that don't apart, so made-up names can't push out real ones. */
const MAX_KEPT = 5_000;

/** A custom domain and the one workspace it serves. */
export interface CustomHost {
  /** The domain, lowercase, with no port. */
  host: string;
  /** Its origin, e.g. "https://reports.agency.example": always on `host`. */
  origin: string;
  workspaceId: string;
  /** The workspace's address. */
  slug: string;
}

export interface CustomHosts {
  /**
   * The custom domain a request's Host header names, or null for every other host. Rejects with
   * CustomHostError when it can't tell: refuse the request, never treat it as another host's.
   */
  match(host: string | null): Promise<CustomHost | null>;
  /**
   * The origin a workspace's links go on, for a link made where no request is on its domain, or
   * null for the workspace's usual address. Never rejects, and never call it inside a transaction.
   */
  originFor(workspaceId: string): Promise<string | null>;
}

/** Whether a host is a custom domain couldn't be told. */
export class CustomHostError extends Error {
  override readonly name = "CustomHostError";
}

export interface CustomHostDeps {
  /** Asks the plugin whose domain a host is, failing past a timeout. */
  ask: (host: string) => Promise<unknown>;
  /** Asks the plugin for a workspace's domain, failing past a timeout. */
  askOrigin?: ((workspace: { id: string; slug: string }) => Promise<unknown>) | undefined;
  /** The app role's database, to look up a workspace's address. */
  tenant: () => Pick<TenantDatabase, "withWorkspace">;
  onError: (error: unknown) => void;
  env?: Env;
  now?: () => number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A DNS name of two labels or more whose last isn't a number, so never an IP address. */
const NAME =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The name in a Host header that could be a custom domain, or null: not one of the install's own
 * hosts, an address, a single label or anything malformed. Those are never asked about.
 */
export function customHostName(host: string | null, env: Env = process.env): string | null {
  const name = (host ?? "")
    .toLowerCase()
    .replace(/:\d{1,5}$/, "")
    .replace(/\.$/, "");
  if (!NAME.test(name)) return null;
  if (name === URL.parse(env.BACKCAST_BASE_URL ?? "")?.hostname) return null;
  const domain = workspaceDomain(env)?.domain;
  return domain && (name === domain || name.endsWith(`.${domain}`)) ? null : name;
}

interface Kept {
  until: number;
  answer: Promise<CustomHost | null>;
}

export function customHostMatcher(deps: CustomHostDeps): CustomHosts {
  const env = deps.env ?? process.env;
  const now = deps.now ?? Date.now;
  const matches = new Map<string, Kept>();
  const misses = new Map<string, Kept>();
  const asking = new Map<string, Promise<CustomHost | null>>();

  const slugOf = async (id: string): Promise<string | null> => {
    const [row] = await deps
      .tenant()
      .withWorkspace(id, (tx) =>
        tx.select({ slug: workspaces.slug }).from(workspaces).where(eq(workspaces.id, id)),
      );
    return row?.slug ?? null;
  };

  /** The plugin's answer, checked: throws for anything but null or a workspace's own domain. */
  async function read(host: string): Promise<CustomHost | null> {
    const answer = await deps.ask(host);
    if (answer === null || answer === undefined) return null;
    const { workspaceId, origin } = answer as { workspaceId?: unknown; origin?: unknown };
    if (typeof workspaceId !== "string" || !UUID.test(workspaceId)) {
      throw new TypeError("the host's customHost must answer a workspace's id");
    }
    const url = typeof origin === "string" ? URL.parse(origin) : null;
    // Plain http only where the install itself is.
    const secure = URL.parse(env.BACKCAST_BASE_URL ?? "")?.protocol !== "http:";
    if (
      !url ||
      url.hostname !== host ||
      (url.protocol !== "https:" && (secure || url.protocol !== "http:")) ||
      (origin !== url.origin && origin !== `${url.origin}/`)
    ) {
      throw new TypeError(
        "the host's customHost must answer an origin on the host it was asked about",
      );
    }
    const id = workspaceId.toLowerCase();
    const slug = await slugOf(id);
    if (slug === null) throw new TypeError("the host's customHost answered no such workspace");
    return { host, origin: url.origin, workspaceId: id, slug };
  }

  function keep(host: string, answer: Promise<CustomHost | null>, found: boolean, ms: number) {
    // Set again, so the oldest is first out.
    matches.delete(host);
    misses.delete(host);
    const kept = found ? matches : misses;
    kept.set(host, { until: now() + ms, answer });
    const oldest = kept.keys().next().value;
    if (kept.size > MAX_KEPT && oldest !== undefined) kept.delete(oldest);
  }

  async function ask(host: string, last: Kept | undefined): Promise<CustomHost | null> {
    try {
      const found = await read(host);
      keep(host, Promise.resolve(found), found !== null, CUSTOM_HOST_ANSWER_MS);
      return found;
    } catch (error) {
      deps.onError(error);
      // Its last answer stands in for a few minutes, so a blip doesn't take the domain down.
      // `until` isn't moved, so it can't stand in for longer than that however often it's asked.
      if (last && now() < last.until + CUSTOM_HOST_STALE_MS) return last.answer;
      const failed = Promise.reject<CustomHost | null>(
        new CustomHostError("whose domain this is couldn't be told"),
      );
      failed.catch(() => undefined);
      keep(host, failed, false, RETRY_MS);
      return failed;
    }
  }

  async function match(header: string | null): Promise<CustomHost | null> {
    const host = customHostName(header, env);
    if (host === null) return null;
    const kept = matches.get(host) ?? misses.get(host);
    if (kept && now() < kept.until) return kept.answer;
    let asked = asking.get(host);
    if (!asked) {
      // A failure that was kept is nothing to stand in.
      const last =
        kept &&
        (await kept.answer.then(
          () => kept,
          () => undefined,
        ));
      asked = asking.get(host);
      if (!asked) {
        asked = ask(host, last).finally(() => asking.delete(host));
        asking.set(host, asked);
      }
    }
    return asked;
  }

  return {
    match,
    async originFor(workspaceId) {
      const askOrigin = deps.askOrigin;
      if (!askOrigin) return null;
      try {
        const slug = await slugOf(workspaceId);
        if (slug === null) return null;
        const answer = await askOrigin({ id: workspaceId, slug });
        if (typeof answer !== "string") return null;
        // customHost has the last word on whose domain it is.
        const found = await match(URL.parse(answer)?.host ?? null);
        return found?.workspaceId === workspaceId ? found.origin : null;
      } catch (error) {
        deps.onError(error);
        return null;
      }
    },
  };
}
