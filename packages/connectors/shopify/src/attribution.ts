// Where an order came from and whose it was (ADR 0034): the customer's order index (first or
// repeat purchase), the sales channel, the discount code, and the last visit before the order:
// its landing page, referrer, source and UTM tags. All level 0 under Shopify's protected customer
// data rules: nothing here names, locates or contacts anyone, and the landing page and referrer
// are cut to a path and a host so a query string can't carry an email address or token in.

import { z } from "zod";

/** The order fields attribution is read from, for an `orders` or `order` selection. */
export const ATTRIBUTION_FIELDS = `app { name } discountCode
  customerJourneySummary { customerOrderIndex lastVisit {
    landingPage referrerUrl source utmParameters { source medium campaign content term } } }`;

const str = z.string().nullable().optional();

/** The attribution fields on an order node; absent when the query left them out. */
export const attributionNode = {
  app: z.object({ name: str }).nullable().optional(),
  discountCode: str,
  customerJourneySummary: z
    .object({
      customerOrderIndex: z.int().nullable().optional(),
      lastVisit: z
        .object({
          landingPage: str,
          referrerUrl: str,
          source: str,
          utmParameters: z
            .object({ source: str, medium: str, campaign: str, content: str, term: str })
            .nullable()
            .optional(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
};

const text = (max: number) => z.string().min(1).max(max).nullable();

export const attributionRow = {
  /** The order's position in its customer's orders, from 1; null when Shopify doesn't know. */
  customerOrderIndex: z.int().min(1).nullable(),
  /** `new` on a customer's first order, `returning` after; null when unknown. */
  customerType: z.enum(["new", "returning"]).nullable(),
  /** The app the order came through: "Online Store", "Point of Sale", "Shop". */
  salesChannel: text(200),
  discountCode: text(200),
  /** The last visit's landing page, path only. */
  landingPath: text(500),
  /** The last visit's referrer, host only. */
  referringHost: text(255),
  /** Shopify's name for where the visit came from: "google", "direct", "klaviyo". */
  visitSource: text(200),
  utmSource: text(200),
  utmMedium: text(200),
  utmCampaign: text(200),
  utmContent: text(200),
  utmTerm: text(200),
};

export interface Attribution {
  customerOrderIndex: number | null;
  customerType: "new" | "returning" | null;
  salesChannel: string | null;
  discountCode: string | null;
  landingPath: string | null;
  referringHost: string | null;
  visitSource: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
}

/**
 * Something shaped like an email address: never kept, wherever it turns up. A match can only start
 * where a run of its characters does, so a long landing page address can't make it slow.
 */
const EMAIL = /(?<![^\s@/?#])[^\s@/?#]+@[^\s@/?#]+\.[^\s@/?#]+/;

/** Trimmed and capped; empty, or anything holding an email address, is null. */
function clean(value: string | null | undefined, max = 200): string | null {
  const v = value?.trim() ?? "";
  if (v === "" || EMAIL.test(v) || EMAIL.test(decoded(v))) return null;
  return v.slice(0, max);
}

/** A value with its percent-encoding undone, so `%40` reads as `@`; as it was when malformed. */
function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Pages whose path carries a token or an id of the customer's (an account reset link, a checkout,
 * an order status page): the path is cut after the first such segment, wherever it is, since a
 * market's locale (`/en-ca/account/...`) or a shop id can come before it.
 */
const PRIVATE_PATHS = new Set(["account", "checkout", "checkouts", "orders", "password", "tools"]);
/** A path segment that looks like a token or an id: long with a digit, or six digits or more. */
const TOKEN = /^(?:(?=.*[0-9])[A-Za-z0-9_-]{16,}|[0-9]{6,})$/;

/** A landing page's path, without its query string, fragment, tokens or ids. */
export function landingPathOf(url: string | null | undefined): string | null {
  if (!url) return null;
  let path: string;
  try {
    path = new URL(url, "https://shop.invalid").pathname;
  } catch {
    return null;
  }
  const all = path.split("/").filter((s) => s !== "");
  const cut = all.findIndex((s) => PRIVATE_PATHS.has(s.toLowerCase()));
  const segments = cut === -1 ? all : all.slice(0, cut + 1);
  return clean(`/${segments.map((s) => (TOKEN.test(s) ? ":id" : s)).join("/")}`, 500);
}

/** A referrer's host, lowercased; null when it isn't a web address. */
export function referringHostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return clean(u.hostname.toLowerCase(), 255);
  } catch {
    return null;
  }
}

/** An order's attribution. A value Shopify sends in a shape we don't expect is left out. */
export function attributionOf(o: {
  app?: { name?: string | null | undefined } | null | undefined;
  discountCode?: string | null | undefined;
  customerJourneySummary?: z.infer<typeof attributionNode.customerJourneySummary> | undefined;
}): Attribution {
  const journey = o.customerJourneySummary;
  const index = journey?.customerOrderIndex;
  const customerOrderIndex = typeof index === "number" && index >= 1 ? index : null;
  const visit = journey?.lastVisit;
  const utm = visit?.utmParameters;
  return {
    customerOrderIndex,
    customerType:
      customerOrderIndex === null ? null : customerOrderIndex === 1 ? "new" : "returning",
    salesChannel: clean(o.app?.name),
    discountCode: clean(o.discountCode),
    landingPath: landingPathOf(visit?.landingPage),
    referringHost: referringHostOf(visit?.referrerUrl),
    visitSource: clean(visit?.source),
    utmSource: clean(utm?.source),
    utmMedium: clean(utm?.medium),
    utmCampaign: clean(utm?.campaign),
    utmContent: clean(utm?.content),
    utmTerm: clean(utm?.term),
  };
}
