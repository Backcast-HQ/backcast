import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { catalogInputs, periods, resolveInput, UNBOUND } from "../src/index.ts";

describe("bindings", () => {
  it("binds or lists every input the catalog uses, under both revenue scopes", () => {
    for (const input of catalogInputs()) {
      for (const scope of ["whole_store", "attributed"] as const) {
        expect(() => resolveInput(input, scope), input).not.toThrow();
      }
    }
  });

  it("reads a paired rate's part only on the rows that report its pair", () => {
    for (const key of [
      "spend~video_views",
      "spend~paid_engagements",
      "impressions~paid_engagements",
    ]) {
      const resolved = resolveInput(key, "whole_store");
      expect(resolved, key).toHaveProperty("bindings");
      if (!("bindings" in resolved)) continue;
      expect(resolved.bindings).toHaveLength(1);
      expect(resolved.bindings[0]?.rows, key).toBeDefined();
    }
    // A pair on another table reads nothing, so the part is unbound, never all the rows.
    expect(resolveInput("sessions~video_views", "whole_store")).toHaveProperty("unbound");
    expect(resolveInput("spend~reach", "whole_store")).toHaveProperty("unbound");
  });

  it("lists nothing as unbound that is also bound", () => {
    for (const input of Object.keys(UNBOUND)) {
      expect(resolveInput(input, "whole_store")).toHaveProperty("unbound");
    }
  });

  it("binds conversion inputs only to what the brand chose", () => {
    expect(resolveInput("leads", "whole_store")).toHaveProperty("unbound");
    expect(resolveInput("leads", "whole_store", "net", { leadEvents: [] })).toHaveProperty(
      "unbound",
    );
    expect(
      resolveInput("leads", "whole_store", "net", { leadEvents: ["form_submit"] }),
    ).toHaveProperty("bindings");
    expect(resolveInput("orders", "attributed")).toHaveProperty("unbound");
    expect(resolveInput("revenue", "attributed")).toHaveProperty("unbound");
    const purchaseActions = [{ connectionId: "c", actionId: "omni_purchase" }];
    expect(resolveInput("orders", "attributed", "net", { purchaseActions: [] })).toHaveProperty(
      "unbound",
    );
    for (const input of ["orders", "revenue"]) {
      expect(resolveInput(input, "attributed", "net", { purchaseActions })).toHaveProperty(
        "bindings",
      );
    }
    // The choice is for attributed values only.
    expect(resolveInput("orders", "whole_store", "net", { purchaseActions })).toEqual(
      resolveInput("orders", "whole_store"),
    );
    expect(resolveInput("orders", "whole_store")).toHaveProperty("bindings");
    expect(resolveInput("revenue", "whole_store")).toHaveProperty("bindings");
  });

  it("reads email from campaigns and flows, which add up", () => {
    const resolved = resolveInput("delivered", "whole_store");
    expect("bindings" in resolved && resolved.bindings).toHaveLength(2);
  });

  it("reads SMS from the same tables' sms rows, and email from only its own (ADR 0058)", () => {
    const filters = (input: string) => {
      const resolved = resolveInput(input, "whole_store");
      if (!("bindings" in resolved)) throw new Error(`${input} is unbound`);
      return resolved.bindings.map((b) => {
        const text = new PgDialect().sqlToQuery(b.filter ?? sql``).sql;
        return text.slice(text.lastIndexOf("=") + 1).trim();
      });
    };
    expect(filters("sms_clicks")).toEqual(["'sms'", "'sms'"]);
    expect(filters("sms_conversion_value")).toEqual(["'sms'", "'sms'"]);
    expect(filters("email_clicks")).toEqual(["'email'", "'email'"]);
    expect(filters("delivered")).toEqual(["'email'", "'email'"]);
    // A campaign or flow is one effort whatever its channels, so its SMS reads on it too.
    const sms = resolveInput("sms_delivered", "whole_store");
    expect("bindings" in sms && sms.bindings.map((b) => b.effortObject?.type)).toEqual([
      "email_campaign",
      "email_flow",
    ]);
  });
});

describe("periods", () => {
  it("splits into Monday weeks, partial at either end", () => {
    // 2026-03-01 is a Sunday.
    expect(periods("2026-03-01", "2026-03-10", "week")).toEqual([
      { from: "2026-03-01", to: "2026-03-01" },
      { from: "2026-03-02", to: "2026-03-08" },
      { from: "2026-03-09", to: "2026-03-10" },
    ]);
  });

  it("splits into calendar months, across a year end", () => {
    expect(periods("2025-12-15", "2026-02-03", "month")).toEqual([
      { from: "2025-12-15", to: "2025-12-31" },
      { from: "2026-01-01", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-02-03" },
    ]);
  });

  it("gives one row per day, or one for the whole range", () => {
    expect(periods("2026-02-27", "2026-03-01", "day").map((p) => p.from)).toEqual([
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
    ]);
    expect(periods("2026-01-01", "2026-12-31", "total")).toEqual([
      { from: "2026-01-01", to: "2026-12-31" },
    ]);
  });
});
