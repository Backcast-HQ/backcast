// Whether a workspace keeps an audit log (ADR 0061): asked at most once a minute, and what stands in
// when the host can't answer.
import { describe, expect, it, vi } from "vitest";
import { AUDIT_ANSWER_MS, auditGate, type AuditGateDeps } from "../src/index.ts";

const W = { id: "11111111-1111-4111-8111-111111111111", slug: "acme" };
const OTHER = { id: "22222222-2222-4222-8222-222222222222", slug: "other" };

function gate(ask: AuditGateDeps["ask"]) {
  const clock = { now: 1_000 };
  const onError = vi.fn();
  const tenant = vi.fn(() => {
    throw new Error("nothing should reach the database");
  });
  return { clock, onError, tenant, log: auditGate({ ask, onError, tenant, now: () => clock.now }) };
}

describe("auditGate", () => {
  it("is off with no host, reading nothing", async () => {
    const { log, tenant } = gate(undefined);
    expect(log.enabled).toBe(false);
    expect(await log.on(W)).toBe(false);
    expect(await log.context(W, { kind: "system" })).toBeNull();
    expect(await log.system(W.id)).toBeNull();
    expect(tenant).not.toHaveBeenCalled();
  });

  it("asks once a minute for each workspace, sharing the answer", async () => {
    const ask = vi.fn(async (w: { slug: string }) => w.slug === "acme");
    const { log, clock } = gate(ask);
    expect(await Promise.all([log.on(W), log.on(W), log.on(OTHER)])).toEqual([true, true, false]);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenCalledWith(W);
    clock.now += AUDIT_ANSWER_MS - 1;
    await log.on(W);
    expect(ask).toHaveBeenCalledTimes(2);
    clock.now += 1;
    await log.on(W);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("gives a transaction its actor when the log is on, and nothing when it's off", async () => {
    const { log } = gate(async (w) => w.slug === "acme");
    expect(await log.context(W, { kind: "system" })).toEqual({
      workspaceId: W.id,
      actor: { kind: "system" },
    });
    expect(await log.context(OTHER, { kind: "system" })).toBeNull();
  });

  it("writes when the host fails and never answered", async () => {
    const { log, onError } = gate(async () => {
      throw new Error("down");
    });
    expect(await log.on(W)).toBe(true);
    // Kept too, so an outage costs one wait a minute.
    expect(await log.on(W)).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("goes by the host's last answer through an outage, then by its next", async () => {
    let answer: boolean | null = false;
    const { log, clock, onError } = gate(async () => {
      if (answer === null) throw new Error("down");
      return answer;
    });
    expect(await log.on(W)).toBe(false);
    answer = null;
    for (let i = 0; i < 3; i += 1) {
      clock.now += AUDIT_ANSWER_MS;
      expect(await log.on(W)).toBe(false);
    }
    expect(onError).toHaveBeenCalledTimes(3);
    answer = true;
    clock.now += AUDIT_ANSWER_MS;
    expect(await log.on(W)).toBe(true);
  });
});
