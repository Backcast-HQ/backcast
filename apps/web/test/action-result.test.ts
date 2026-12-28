// How a server action's answer is told (lib/action-result.ts): once, wherever the form that asked is
// by the time it lands. The hooks over it are checked in a browser (e2e/action-results.spec.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHECK_AGAIN_MS,
  NO_ANSWER,
  quoted,
  tellResult,
  type ActionResult,
  type TellOptions,
} from "../lib/action-result.ts";

const said: { tone: "success" | "error"; message: string; retry: boolean }[] = [];
let retry: (() => void) | undefined;
const toast = Object.assign(
  (message: string) => {
    said.push({ tone: "success", message, retry: false });
  },
  {
    error: (message: string, options?: { retry?: (() => void) | undefined }) => {
      retry = options?.retry;
      said.push({ tone: "error", message, retry: retry !== undefined });
    },
  },
);

const routed = (digest: string) => Object.assign(new Error(digest), { digest });
const outdated = new Error("Server Action was not found");
const next = {
  // As Next's own: its redirects and "not found" are thrown on, anything else is let by.
  rethrow: (error: unknown) => {
    if ((error as { digest?: string }).digest?.startsWith("NEXT_")) throw error;
  },
  isOutdated: (error: unknown) => error === outdated,
};

const tell = (
  call: () => Promise<ActionResult>,
  options: Partial<TellOptions<ActionResult>> = {},
) => tellResult(call, { toast, ...options }, next);
const answers = (result: ActionResult) => () => Promise.resolve(result);
const fails = (error: unknown) => () => Promise.reject(error);

beforeEach(() => {
  said.length = 0;
  retry = undefined;
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a success", () => {
  it("is a toast, after what the form does next", async () => {
    const order: string[] = [];
    const onDone = () => order.push(`closed with ${said.length} said`);
    await tell(answers({ done: "Saved." }), { onDone });
    expect(order).toEqual(["closed with 0 said"]);
    expect(said).toEqual([{ tone: "success", message: "Saved.", retry: false }]);
  });

  it("is told when the form has gone, and only once", async () => {
    await tell(answers({ done: "Saved." }), { onError: () => {}, shown: () => false });
    await vi.runAllTimersAsync();
    expect(said).toHaveLength(1);
  });

  it("with nothing to say leaves it to the page", async () => {
    const onDone = vi.fn();
    await tell(answers({}), { onDone });
    expect(onDone).toHaveBeenCalledOnce();
    expect(said).toEqual([]);
  });
});

describe("an error", () => {
  it("stays in the form that asked, and isn't said again", async () => {
    const onError = vi.fn();
    const result = await tell(answers({ error: "Enter a name.", field: "name" }), { onError });
    await vi.runAllTimersAsync();
    expect(onError).toHaveBeenCalledWith(
      "Enter a name.",
      { error: "Enter a name.", field: "name" },
      true,
    );
    expect(result.field).toBe("name");
    expect(said).toEqual([]);
  });

  it("is a toast with no form, or once the form has gone", async () => {
    await tell(answers({ error: "You may not." }));
    const onError = vi.fn();
    await tell(answers({ error: "It's gone." }), { onError, shown: () => false });
    expect(onError).not.toHaveBeenCalled();
    expect(said.map((s) => s.message)).toEqual(["You may not.", "It's gone."]);
  });

  it("is a toast when the answer's own page takes the form away", async () => {
    let shown = true;
    await tell(answers({ error: "It's gone." }), { onError: () => {}, shown: () => shown });
    expect(said).toEqual([]);
    shown = false;
    await vi.advanceTimersByTimeAsync(CHECK_AGAIN_MS);
    expect(said.map((s) => s.message)).toEqual(["It's gone."]);
  });

  it("isn't said late, once it was fixed and sent again", async () => {
    let shown = true;
    let superseded = false;
    await tell(answers({ error: "Tick the box." }), {
      onError: () => {},
      shown: () => shown,
      superseded: () => superseded,
    });
    // Sent again at once, and done: the form went with it.
    superseded = true;
    shown = false;
    await vi.runAllTimersAsync();
    expect(said).toEqual([]);
  });

  it("offers to try again only where the action says it may pass and it's safe to", async () => {
    await tell(answers({ error: "Only owners may." }), { repeat: () => {} });
    await tell(answers({ error: "Couldn't queue it.", again: true }));
    expect(said.map((s) => s.retry)).toEqual([false, false]);
    const repeat = vi.fn();
    await tell(answers({ error: "Couldn't queue it.", again: true }), { repeat });
    expect(said.at(-1)?.retry).toBe(true);
    retry?.();
    expect(repeat).toHaveBeenCalledOnce();
  });
});

describe("an action that gives no answer", () => {
  it("says so in words of its own, never the error's", async () => {
    const result = await tell(fails(new Error("connect ECONNREFUSED 10.0.0.4:5432")));
    expect(result.error).toBe(NO_ANSWER.once);
    expect(said).toEqual([{ tone: "error", message: NO_ANSWER.once, retry: false }]);
  });

  it("offers to try again where that's safe", async () => {
    await tell(fails(new TypeError("Failed to fetch")), { repeat: () => {} });
    expect(said).toEqual([{ tone: "error", message: NO_ANSWER.repeatable, retry: true }]);
  });

  it("stays in the form, with the same words", async () => {
    const onError = vi.fn();
    await tell(fails(new Error("boom")), { onError });
    expect(onError.mock.calls[0]?.[0]).toBe(NO_ANSWER.once);
    // Nothing was refused, so nothing typed is thrown away.
    expect(onError.mock.calls[0]?.[2]).toBe(false);
    expect(said).toEqual([]);
  });

  it("keeps what the last answer left on the page, but not its error's field", async () => {
    const kept = { done: "Read.", field: "name", again: true as const, read: "three columns" };
    const result = await tell(fails(new Error("boom")), { onError: () => {}, kept });
    expect(result).toMatchObject({ read: "three columns", error: NO_ANSWER.once });
    expect([result.done, result.field, result.again]).toEqual([undefined, undefined, undefined]);
  });

  it("asks for a reload when the page is older than the app", async () => {
    await tell(fails(outdated), { repeat: () => {} });
    expect(said).toEqual([{ tone: "error", message: NO_ANSWER.outdated, retry: false }]);
  });
});

describe("an action that goes on to another page", () => {
  it("is thrown on for Next to follow, saying what was done", async () => {
    const redirect = routed("NEXT_REDIRECT;push;/w/demo/b/1/reports;303;");
    await expect(tell(fails(redirect), { moved: "Report deleted." })).rejects.toBe(redirect);
    expect(said).toEqual([{ tone: "success", message: "Report deleted.", retry: false }]);
  });

  it("claims nothing when the page is sign-in, or nothing was asked to be said", async () => {
    const signIn = routed("NEXT_REDIRECT;replace;/sign-in?next=%2Fw%2Fdemo;307;");
    await expect(tell(fails(signIn), { moved: "Report deleted." })).rejects.toBe(signIn);
    const ended = routed("NEXT_REDIRECT;replace;/operate-as/ended;307;");
    await expect(tell(fails(ended), { moved: "Report deleted." })).rejects.toBe(ended);
    await expect(tell(fails(routed("NEXT_REDIRECT;push;/w/demo;303;")))).rejects.toThrow();
    expect(said).toEqual([]);
  });

  it("leaves a not found to the page, unless what asked has left it", async () => {
    const missing = routed("NEXT_HTTP_ERROR_FALLBACK;404");
    await expect(tell(fails(missing))).rejects.toBe(missing);
    expect(said).toEqual([]);
    await expect(tell(fails(missing), { shown: () => false })).rejects.toBe(missing);
    expect(said).toEqual([{ tone: "error", message: NO_ANSWER.gone, retry: false }]);
  });
});

describe("a name in a sentence", () => {
  it("is quoted, on one line and cut to a readable length", () => {
    expect(quoted("Looker")).toBe("“Looker”");
    expect(quoted("  Looker\n Studio ")).toBe("“Looker Studio”");
    const long = quoted("é".repeat(200));
    expect([...long]).toHaveLength(62);
    expect(long.endsWith("…”")).toBe(true);
  });
});
