import { Select } from "@backcast/ui";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const html = (el: ReactElement) => renderToStaticMarkup(el);

describe("Select", () => {
  it("is still a native select, with its props, options and value", () => {
    const out = html(
      h(
        Select,
        { id: "period", name: "period", defaultValue: "q", "aria-invalid": true, disabled: true },
        h("option", { value: "m" }, "Monthly"),
        h("option", { value: "q" }, "Quarterly"),
      ),
    );
    expect(out).toMatch(/<select[^>]* id="period"[^>]* name="period"/);
    expect(out).toContain('aria-invalid="true"');
    expect(out).toMatch(/<select[^>]* disabled=""/);
    expect(out).toContain('<option value="q" selected="">Quarterly</option>');
  });

  it("turns off the browser's arrow, leaves room for its own, and draws it", () => {
    const out = html(h(Select, { "aria-label": "Period" }));
    const select = /<select class="([^"]*)"/.exec(out)?.[1] ?? "";
    expect(select.split(" ")).toEqual(expect.arrayContaining(["appearance-none", "pr-9", "pl-3"]));
    // The chevron is decorative: the select's own label names the control.
    expect(out).toMatch(/<svg[^>]*aria-hidden="true"[^>]*class="pointer-events-none[^"]*right-3/);
  });

  it("has the kit's focus, invalid and disabled states", () => {
    const select = /<select class="([^"]*)"/.exec(html(h(Select)))?.[1] ?? "";
    expect(select).toContain("focus-visible:border-focus");
    expect(select).toContain("aria-invalid:border-danger");
    expect(select).toContain("disabled:bg-sunken");
  });

  it("sizes the box with className and the control with selectClassName", () => {
    const out = html(h(Select, { className: "sm:w-44", selectClassName: "font-mono" }));
    expect(out).toMatch(/^<span class="relative block min-w-0 sm:w-44">/);
    expect(/<select class="([^"]*)"/.exec(out)?.[1]).toContain("font-mono");
  });
});
