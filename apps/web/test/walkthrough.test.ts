import { describe, expect, it } from "vitest";
import {
  WALKTHROUGH_STEPS,
  walkthroughFeatures,
  walkthroughSteps,
  type WalkthroughStep,
} from "../lib/walkthrough.ts";

const ids = (steps: readonly WalkthroughStep[]) => steps.map((s) => s.id);

describe("walkthroughSteps", () => {
  it("shows owners and admins every step, in order, when the assistant is on", () => {
    for (const role of ["owner", "admin"] as const) {
      expect(ids(walkthroughSteps({ role, features: ["assistant"] }))).toEqual([
        "brands",
        "connections",
        "overview",
        "targets",
        "reports",
        "assistant",
        "settings",
      ]);
    }
  });

  it("leaves Settings out for members, and the assistant out when it isn't on", () => {
    expect(ids(walkthroughSteps({ role: "member", features: ["assistant"] }))).toEqual([
      "brands",
      "connections",
      "overview",
      "targets",
      "reports",
      "assistant",
    ]);
    expect(ids(walkthroughSteps({ role: "member", features: [] }))).not.toContain("assistant");
  });

  it("gates a step a later feature adds on its feature and roles together", () => {
    const steps: WalkthroughStep[] = [
      { id: "always", icon: "info", title: "Always", body: "Shown to everyone." },
      {
        id: "later",
        icon: "info",
        title: "Later",
        body: "Only owners, with the feature on.",
        roles: ["owner"],
        feature: "assistant",
      },
    ];
    expect(ids(walkthroughSteps({ role: "owner", features: ["assistant"] }, steps))).toEqual([
      "always",
      "later",
    ]);
    expect(ids(walkthroughSteps({ role: "owner", features: [] }, steps))).toEqual(["always"]);
    expect(ids(walkthroughSteps({ role: "admin", features: ["assistant"] }, steps))).toEqual([
      "always",
    ]);
  });

  it("stays short: unique ids, a few steps, two sentences each at most", () => {
    expect(new Set(ids(WALKTHROUGH_STEPS)).size).toBe(WALKTHROUGH_STEPS.length);
    expect(WALKTHROUGH_STEPS.length).toBeLessThanOrEqual(8);
    for (const step of WALKTHROUGH_STEPS) {
      expect(step.body.split(/(?<=\.)\s/).length, step.id).toBeLessThanOrEqual(2);
    }
  });
});

describe("walkthroughFeatures", () => {
  it("turns the assistant on where it has a model, or for whoever can set one", () => {
    expect(walkthroughFeatures({ role: "member", aiModel: "gpt-x" })).toEqual(["assistant"]);
    expect(walkthroughFeatures({ role: "member", aiModel: null })).toEqual([]);
    expect(walkthroughFeatures({ role: "admin", aiModel: null })).toEqual(["assistant"]);
    expect(walkthroughFeatures({ role: "owner", aiModel: null })).toEqual(["assistant"]);
  });
});
