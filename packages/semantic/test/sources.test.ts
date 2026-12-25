// Sourced metric keys (ADR 0042): parsing, which sources each metric has, and that every binding
// says which providers it reads.
import { describe, expect, it } from "vitest";
import {
  bareKeyReads,
  bindingSources,
  catalogInputs,
  genericProviders,
  getMetric,
  isRate,
  METRICS,
  metricSources,
  parseSourcedKey,
  resolveInput,
  sourcedKeyProblem,
  type Binding,
} from "../src/index.ts";

const AD = [
  "adroll",
  "amazon-ads",
  "choozle",
  "criteo",
  "google-ads",
  "linkedin-ads",
  "meta-ads",
  "microsoft-ads",
  "mntn",
  "pinterest-ads",
  "reddit-ads",
  "snapchat-ads",
  "tiktok-ads",
];
/** The ad platforms with conversion actions to pick as purchases: all but MNTN. */
const WITH_ACTIONS = AD.filter((p) => p !== "mntn");
const CONNECTION = "00000000-0000-4000-8000-0000000000aa";

describe("sourced metric keys", () => {
  it("parses a metric and its one source", () => {
    expect(parseSourcedKey("spend@meta-ads")).toEqual({ metric: "spend", source: "meta-ads" });
    expect(parseSourcedKey(`custom.calls@${CONNECTION}`)).toEqual({
      metric: "custom.calls",
      source: CONNECTION,
    });
    for (const key of ["spend", "spend@", "@meta-ads", "spend@meta-ads@google-ads"]) {
      expect(parseSourcedKey(key), key).toBeNull();
    }
  });

  it("lists an input's sources from the providers it's bound on", () => {
    expect(metricSources("spend")).toEqual(AD);
    expect(metricSources("sessions")).toEqual(["ga4"]);
    // Each lead source its own (ADR 0049): never one total of both.
    expect(metricSources("leads")).toEqual(["callrail", "ga4"]);
    expect(metricSources("calls")).toEqual(["callrail"]);
    // Each subscription app its own (ADR 0057); Skio has no charges, so no subscription revenue.
    expect(metricSources("subscriptions_active")).toEqual(["recharge", "skio"]);
    expect(metricSources("subscription_revenue")).toEqual(["recharge"]);
    expect(metricSources("call_answer_rate")).toEqual(["callrail"]);
    expect(metricSources("delivered")).toEqual([
      "attentive",
      "hubspot",
      "klaviyo",
      "mailchimp",
      "omnisend",
    ]);
    // HubSpot attributes no orders to an email (ADR 0026): conversions are Klaviyo's,
    // Mailchimp's through a connected store, Omnisend's and Attentive's, each its own.
    const converting = ["attentive", "klaviyo", "mailchimp", "omnisend"];
    expect(metricSources("email_conversions")).toEqual(converting);
    expect(metricSources("email_conversion_value")).toEqual(converting);
    expect(sourcedKeyProblem("email_conversions@hubspot")).toMatch(
      /has no source hubspot: it has attentive, klaviyo, mailchimp, omnisend/,
    );
    expect(sourcedKeyProblem("email_conversions@attentive")).toBeNull();
    expect(sourcedKeyProblem("email_conversions@mailchimp")).toBeNull();
    expect(sourcedKeyProblem("email_conversions@omnisend")).toBeNull();
    // SMS (ADR 0058): only the platforms whose connectors write `sms` rows, never HubSpot's or
    // Mailchimp's email-only rows, and no open. Attentive's delivered is its sends (ADR 0055), so
    // the delivery rate leaves it out while its click and unsubscribe rates read it.
    for (const key of [
      "sms_sent",
      "sms_delivered",
      "sms_failed",
      "sms_clicks",
      "sms_unsubscribes",
      "sms_conversions",
      "sms_conversion_value",
      "sms_click_rate",
      "sms_unsubscribe_rate",
    ]) {
      expect(metricSources(key), key).toEqual(["attentive", "klaviyo", "omnisend"]);
    }
    expect(metricSources("sms_delivery_rate")).toEqual(["klaviyo", "omnisend"]);
    expect(sourcedKeyProblem("sms_delivery_rate@attentive")).toMatch(
      /sms_delivery_rate has no source attentive: it has klaviyo, omnisend/,
    );
    expect(sourcedKeyProblem("sms_delivered@attentive")).toBeNull();
    expect(sourcedKeyProblem("sms_click_rate@attentive")).toBeNull();
    expect(sourcedKeyProblem("sms_clicks@mailchimp")).toMatch(
      /has no source mailchimp: it has attentive, klaviyo, omnisend/,
    );
    expect(getMetric("sms_open_rate")).toBeUndefined();
    expect(getMetric("sms_opens")).toBeUndefined();
    expect(metricSources("ad_leads")).toEqual([
      "google-ads",
      "linkedin-ads",
      "meta-ads",
      "pinterest-ads",
    ]);
    // The store's revenue, and each ad platform's claim: the source replaces the scope.
    expect(metricSources("revenue")).toEqual([...WITH_ACTIONS, "shopify"].sort());
    expect(metricSources("organic_conversions")).toEqual([]);
    expect(metricSources("custom.calls")).toBeUndefined();
    expect(metricSources("nothing")).toBeUndefined();
  });

  it("leaves a rate's notFrom sources out, where both its parts read them (ADR 0058)", () => {
    const rates = METRICS.filter(isRate).filter((m) => m.notFrom !== undefined);
    expect(rates.map((m) => m.key)).toEqual(["sms_delivery_rate"]);
    for (const rate of rates) {
      for (const source of rate.notFrom ?? []) {
        // Each part has the source, so leaving it out is the rule's doing, never a typo's.
        expect(metricSources(rate.numerator), rate.key).toContain(source);
        expect(metricSources(rate.denominator), rate.key).toContain(source);
        expect(metricSources(rate.key), rate.key).not.toContain(source);
        expect(bareKeyReads(rate.key, new Set([source]))).toEqual([]);
      }
    }
    // A brand with Klaviyo and Attentive: a bare delivery rate reads Klaviyo only.
    expect(bareKeyReads("sms_delivery_rate", new Set(["attentive", "klaviyo"]))).toEqual([
      "klaviyo",
    ]);
  });

  it("gives a rate only the sources both its parts share", () => {
    expect(metricSources("roas")).toEqual(WITH_ACTIONS);
    expect(metricSources("cost_per_order")).toEqual(WITH_ACTIONS);
    expect(metricSources("units_per_order")).toEqual(["shopify"]);
    expect(metricSources("open_rate")).toEqual([
      "attentive",
      "hubspot",
      "klaviyo",
      "mailchimp",
      "omnisend",
    ]);
    // Ad spend over GA4's leads or Shopify's new customers: only a team's custom metric.
    expect(metricSources("cost_per_lead")).toEqual([]);
    expect(metricSources("cost_per_new_customer")).toEqual([]);
  });

  it("lists only the platforms that fill a column some platforms leave null", () => {
    expect(metricSources("thruplays")).toEqual(["meta-ads"]);
    expect(metricSources("cost_per_thruplay")).toEqual(["meta-ads"]);
    expect(metricSources("video_views_6s")).toEqual(["tiktok-ads"]);
    expect(metricSources("video_views_2s")).toEqual(["meta-ads", "snapchat-ads", "tiktok-ads"]);
    expect(metricSources("all_conversions")).toEqual(["google-ads", "microsoft-ads"]);
    expect(metricSources("cart_revenue")).toEqual(["google-ads"]);
    expect(metricSources("view_through_conversions")).toEqual(["google-ads", "mntn"]);
    expect(metricSources("paid_engagements")).toEqual([
      "google-ads",
      "linkedin-ads",
      "pinterest-ads",
    ]);
    expect(metricSources("likes")).toEqual(["linkedin-ads", "tiktok-ads"]);
    expect(metricSources("video_views")).toEqual(
      AD.filter(
        (p) =>
          ![
            "choozle",
            "mntn",
            "microsoft-ads",
            "amazon-ads",
            "pinterest-ads",
            "snapchat-ads",
            "reddit-ads",
            "criteo",
            "adroll",
          ].includes(p),
      ),
    );
    expect(metricSources("video_completions")).toEqual(
      AD.filter(
        (p) =>
          ![
            "choozle",
            "microsoft-ads",
            "amazon-ads",
            "pinterest-ads",
            "snapchat-ads",
            "reddit-ads",
            "criteo",
            "adroll",
          ].includes(p),
      ),
    );
    // ThruPlays are Meta's alone: Google's would always be no data, so it's refused.
    expect(sourcedKeyProblem("thruplays@google-ads")).toMatch(
      /has no source google-ads: it has meta-ads/,
    );
    expect(sourcedKeyProblem("thruplays@meta-ads")).toBeNull();
    // Every platform's spend, still.
    expect(metricSources("spend")).toEqual(AD);
  });

  it("names the organic providers that fill each social column, and Meta's own metrics", () => {
    // ADR 0046: a Page reports no comments, shares or saves by day, so no engagements either.
    // ADR 0050: Pinterest reports no reactions, comments, shares or follows at the account level.
    expect(metricSources("social_likes")).toEqual([
      "facebook-pages",
      "instagram",
      "linkedin-pages",
      "tiktok",
      "youtube",
    ]);
    expect(metricSources("social_comments")).toEqual([
      "instagram",
      "linkedin-pages",
      "tiktok",
      "youtube",
    ]);
    expect(metricSources("social_engagements")).toEqual([
      "instagram",
      "linkedin-pages",
      "tiktok",
      "youtube",
    ]);
    expect(metricSources("social_views")).toEqual(["facebook-pages", "instagram"]);
    expect(metricSources("social_saves")).toEqual(["instagram", "pinterest"]);
    expect(metricSources("social_platform_engagements")).toEqual([
      "facebook-pages",
      "instagram",
      "pinterest",
    ]);
    expect(metricSources("social_video_views")).toEqual(["facebook-pages", "tiktok", "youtube"]);
    expect(metricSources("social_reach")).toEqual(["facebook-pages", "instagram", "tiktok"]);
    expect(metricSources("social_outbound_clicks")).toEqual(["pinterest", "tiktok"]);
    // The views-based rate is Instagram's alone; the impressions-based one isn't Meta's, and
    // neither is TikTok's (no impressions) or Pinterest's (no engagements).
    expect(metricSources("social_view_engagement_rate")).toEqual(["instagram"]);
    // ADR 0022: LinkedIn Pages has impressions, clicks and paid gains; ADR 0050 Pinterest too.
    expect(metricSources("social_engagement_rate")).toEqual(["linkedin-pages"]);
    expect(metricSources("social_impressions")).toEqual(["linkedin-pages", "pinterest"]);
    expect(metricSources("social_clicks")).toEqual(["linkedin-pages", "pinterest"]);
    expect(metricSources("followers_gained_paid")).toEqual(["linkedin-pages"]);
    expect(metricSources("followers_lost")).toEqual([
      "facebook-pages",
      "instagram",
      "tiktok",
      "youtube",
    ]);
    expect(metricSources("followers_gained")).toEqual([
      "facebook-pages",
      "instagram",
      "linkedin-pages",
      "tiktok",
      "youtube",
    ]);
    expect(metricSources("net_followers")).toEqual(metricSources("followers_gained"));
    expect(metricSources("followers")).toEqual([
      "facebook-pages",
      "instagram",
      "linkedin-pages",
      "pinterest",
      "tiktok",
      "youtube",
    ]);
    expect(sourcedKeyProblem("social_comments@facebook-pages")).toMatch(/has no source/);
    expect(sourcedKeyProblem("social_impressions@youtube")).toMatch(/has no source/);
    expect(sourcedKeyProblem("followers_lost@linkedin-pages")).toMatch(/has no source/);
    // Each its own source, apart from its ad platform (ADR 0042, 0050).
    expect(sourcedKeyProblem("social_video_views@tiktok")).toBeNull();
    expect(sourcedKeyProblem("social_likes@pinterest")).toMatch(/has no source/);
    expect(sourcedKeyProblem("social_engagements@pinterest")).toMatch(/has no source/);
    expect(sourcedKeyProblem("social_engagement_rate@tiktok")).toMatch(/has no source/);
    expect(sourcedKeyProblem("social_video_views@pinterest")).toMatch(/has no source/);
    expect(sourcedKeyProblem("social_saves@tiktok")).toMatch(/has no source/);
    expect(sourcedKeyProblem("social_outbound_clicks@tiktok-ads")).toMatch(/has no source/);
  });

  it("says why a sourced key can't be asked for", () => {
    expect(sourcedKeyProblem("spend@meta-ads")).toBeNull();
    expect(sourcedKeyProblem("revenue@shopify")).toBeNull();
    expect(sourcedKeyProblem(`custom.calls@${CONNECTION}`)).toBeNull();
    expect(sourcedKeyProblem("spend")).toMatch(/names no source/);
    expect(sourcedKeyProblem("spend@shopify")).toMatch(
      /has no source shopify: it has adroll, amazon-ads, choozle/,
    );
    expect(sourcedKeyProblem("cost_per_lead@ga4")).toMatch(/only a custom metric/);
    expect(sourcedKeyProblem("organic_conversions@ga4")).toMatch(/no source yet/);
    expect(sourcedKeyProblem("custom.calls@sheets")).toMatch(/connection's id/);
    expect(sourcedKeyProblem("nothing@meta-ads")).toMatch(/unknown metric/);
  });

  it("never lists a generic connector as a catalog metric's source", () => {
    expect(genericProviders().sort()).toEqual(["csv", "http", "sheets"]);
    for (const metric of METRICS) {
      for (const source of metricSources(metric.key) ?? []) {
        expect(genericProviders(), `${metric.key}@${source}`).not.toContain(source);
      }
    }
  });
});

describe("binding sources", () => {
  const every = {
    leadEvents: ["lead"],
    purchaseActions: [{ connectionId: CONNECTION, actionId: "purchase" }],
    leadActions: [{ connectionId: CONNECTION, actionId: "lead" }],
  };
  const all = (b: Binding): Binding[] => [b, ...(b.recuts ?? []).flatMap(all)];

  it("names the providers every binding reads, under both revenue scopes", () => {
    for (const input of catalogInputs()) {
      for (const scope of ["whole_store", "attributed"] as const) {
        const resolved = resolveInput(input, scope, "net", every);
        if (!("bindings" in resolved)) continue;
        // A part paired by platform (ADR 0032) may name none of a re-cut's: that one reads nothing.
        for (const b of resolved.bindings.flatMap(all)) {
          const named = b.providers !== undefined || bindingSources(b).length > 0;
          expect(named, `${input} (${scope})`).toBe(true);
        }
      }
    }
  });

  it("gives every bound catalog input at least one source", () => {
    for (const input of catalogInputs().filter((i) => getMetric(i) !== undefined)) {
      const bound = (["whole_store", "attributed"] as const).some(
        (scope) => "bindings" in resolveInput(input, scope, "net", every),
      );
      if (bound) expect(metricSources(input)?.length, input).toBeGreaterThan(0);
    }
  });
});

describe("bareKeyReads", () => {
  const has = new Set(["shopify", "ga4", "google-ads", "meta-ads", "sheets"]);

  it("says which of a brand's sources a bare key adds up, every part's for a rate", () => {
    expect(bareKeyReads("spend", has)).toEqual(["google-ads", "meta-ads"]);
    expect(bareKeyReads("revenue", has)).toEqual(["shopify"]);
    expect(bareKeyReads("revenue", has, "attributed")).toEqual(["google-ads", "meta-ads"]);
    // Whole-store ROAS is Shopify's sales over every ad platform's spend.
    expect(bareKeyReads("roas", has)).toEqual(["google-ads", "meta-ads", "shopify"]);
    expect(bareKeyReads("cost_per_lead", has)).toEqual(["ga4", "google-ads", "meta-ads"]);
    expect(bareKeyReads("sessions", has)).toEqual(["ga4"]);
  });

  it("reads nothing where a part has no source, and for a key not in the catalog", () => {
    expect(bareKeyReads("roas", new Set(["meta-ads"]))).toEqual([]);
    expect(bareKeyReads("search_clicks", has)).toEqual([]);
    expect(bareKeyReads("nope", has)).toEqual([]);
  });
});
