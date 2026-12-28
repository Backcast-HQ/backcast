// Whether a workspace is open only to people who came through its identity provider (ADR 0064:
// HostServices.requireSso). Asked where membership is checked, on every request, so it holds for
// someone already signed in as much as for someone signing in.
import type { SystemDatabase } from "@backcast/db";
import { askWithin, SSO_TIMEOUT_MS, type HostWorkspace } from "@backcast/plugin-api";
import { getSystemDb } from "./db.ts";
import { hostServices } from "./plugins.ts";

/** How long an answer is kept, and how much longer the last one stands in for a host that fails. */
export const REQUIRE_SSO_ANSWER_MS = 60_000;
export const REQUIRE_SSO_STALE_MS = 5 * 60_000;
/** How long after a failure before the host is asked about that workspace again. */
const RETRY_MS = 5_000;
const MAX_KEPT = 5_000;

export interface RequireSsoDeps {
  ask: (workspace: HostWorkspace) => Promise<unknown>;
  system: () => Pick<SystemDatabase, "sso">;
  onError: (error: unknown) => void;
  now?: () => number;
}

interface Kept {
  until: number;
  answer: boolean;
  /** The last thing the host itself said, and when that stops standing in. */
  said?: { answer: boolean; until: number };
}

/**
 * Asks at most once a minute per workspace; requests at once share the ask. A host that fails is
 * stood in for by its last answer, then by whether the workspace has a provider: wrongly yes costs
 * a member a trip to a provider that works, and wrongly no lets in someone the customer cut off at
 * its provider. With none there's nowhere to send anyone, and a yes would only lock people out.
 */
export function requireSsoGate(
  deps: RequireSsoDeps,
): (workspace: HostWorkspace) => Promise<boolean> {
  const now = deps.now ?? Date.now;
  const answers = new Map<string, Kept>();
  const asking = new Map<string, Promise<boolean>>();

  function keep(id: string, kept: Kept): boolean {
    // Set again, so the one asked about longest ago is first out.
    answers.delete(id);
    answers.set(id, kept);
    const oldest = answers.keys().next().value;
    if (answers.size > MAX_KEPT && oldest !== undefined) answers.delete(oldest);
    return kept.answer;
  }

  async function ask(workspace: HostWorkspace): Promise<boolean> {
    const said = answers.get(workspace.id)?.said;
    try {
      const answer = await deps.ask({ id: workspace.id, slug: workspace.slug });
      if (typeof answer !== "boolean") {
        throw new TypeError("the host's requireSso must answer true or false");
      }
      const until = now() + REQUIRE_SSO_ANSWER_MS;
      const stale = until + REQUIRE_SSO_STALE_MS;
      return keep(workspace.id, { until, answer, said: { answer, until: stale } });
    } catch (error) {
      deps.onError(error);
      const answer =
        said && now() < said.until
          ? said.answer
          : (await deps.system().sso.forMember(workspace.id, "")) !== null;
      return keep(workspace.id, { until: now() + RETRY_MS, answer, ...(said ? { said } : {}) });
    }
  }

  return (workspace) => {
    const kept = answers.get(workspace.id);
    if (kept && now() < kept.until) return Promise.resolve(kept.answer);
    let asked = asking.get(workspace.id);
    if (!asked) {
      asked = ask(workspace).finally(() => asking.delete(workspace.id));
      asking.set(workspace.id, asked);
    }
    return asked;
  };
}

let gate: ReturnType<typeof requireSsoGate> | undefined;

/** Whether the workspace requires its provider. False, and nothing asked, with no such service. */
export async function ssoRequired(workspace: HostWorkspace): Promise<boolean> {
  const service = hostServices().requireSso;
  if (!service) return false;
  gate ??= requireSsoGate({
    ask: (about) => askWithin("requireSso", SSO_TIMEOUT_MS, () => service(about)),
    system: getSystemDb,
    // The error's class only: a host's own message may name what a log shouldn't.
    onError: (error) =>
      console.error(
        "The host's requireSso service failed:",
        error instanceof Error ? error.name : "unknown",
      ),
  });
  return gate(workspace);
}
