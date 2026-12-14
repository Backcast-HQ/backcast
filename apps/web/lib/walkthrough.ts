import type { MembershipRole } from "@backcast/db";
import type { IconName } from "@backcast/ui";
import { canManageAi } from "./ai-forms.ts";

/**
 * Features a step can wait for. A feature that ships later adds its name here, the workspace's
 * layout says whether it's on (`walkthroughFeatures`), and its step names it.
 */
export type WalkthroughFeature =
  /** The assistant answers here: the workspace has a model, or this person can set one. */
  "assistant";

/** One step of the first-login walkthrough: a short title and a sentence or two. */
export interface WalkthroughStep {
  /** Stable, for keys and tests. */
  id: string;
  icon: IconName;
  title: string;
  body: string;
  /** Shown only to these roles. None: everyone. */
  roles?: readonly MembershipRole[];
  /** Shown only when this feature is on. None: always. */
  feature?: WalkthroughFeature;
}

/** Who's reading, and what the workspace has on. */
export interface WalkthroughContext {
  role: MembershipRole;
  features: readonly WalkthroughFeature[];
}

/**
 * How Backcast works, in the order someone meets it (issue #185). Short, and only what's there
 * today: a feature adds its step when it ships, gated with `feature` or `roles` if not everyone has
 * it. Keep each body to two sentences, and the whole list under about eight steps.
 */
export const WALKTHROUGH_STEPS: readonly WalkthroughStep[] = [
  {
    id: "brands",
    icon: "brands",
    title: "Brands",
    body: "A brand is any business you report on: a client, or your own company. Brands lists them all, and Choose a brand in the menu opens one.",
  },
  {
    id: "connections",
    icon: "warehouse",
    title: "Connections",
    body: "Each brand's Connections bring in its store, ad platforms, email and analytics. Backcast keeps them in sync on its own, with their history.",
  },
  {
    id: "overview",
    icon: "overview",
    title: "Overview",
    body: "A brand's Overview opens on its Dashboard: last month's headline numbers against the month before and its targets.",
  },
  {
    id: "targets",
    icon: "target",
    title: "Engagements and targets",
    body: "Every campaign, email send and flow becomes an effort. Group efforts into engagements and set targets on them, internal or shared with the people you report to.",
  },
  {
    id: "reports",
    icon: "report",
    title: "Reports",
    body: "Build a report from a starter or a template, save it, and share a read-only link with the people you report to.",
  },
  {
    id: "assistant",
    icon: "spark",
    title: "Assistant",
    body: "Ask about a brand's numbers in plain words with the Assistant button at the foot of its pages. Every number in its answers comes from your data, and is checked against it.",
    feature: "assistant",
  },
  {
    id: "settings",
    icon: "settings",
    title: "Settings",
    body: "Invite your team, add the apps your connections sign in with, and choose the assistant's AI model in the workspace's Settings.",
    roles: ["owner", "admin"],
  },
];

/** The steps this person sees, in order. */
export function walkthroughSteps(
  context: WalkthroughContext,
  steps: readonly WalkthroughStep[] = WALKTHROUGH_STEPS,
): WalkthroughStep[] {
  return steps.filter(
    (step) =>
      (!step.roles || step.roles.includes(context.role)) &&
      (!step.feature || context.features.includes(step.feature)),
  );
}

/** What the workspace has on, for the steps that wait for a feature. */
export function walkthroughFeatures(workspace: {
  role: MembershipRole;
  /** The assistant's model, or null when the workspace hasn't set one. */
  aiModel: string | null;
}): WalkthroughFeature[] {
  const features: WalkthroughFeature[] = [];
  // A member with no model to ask has nothing to try; an owner or admin can set one.
  if (workspace.aiModel !== null || canManageAi(workspace.role)) features.push("assistant");
  return features;
}
