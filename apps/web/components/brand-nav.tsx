"use client";

import { usePathname } from "next/navigation";
import { Fragment, useId } from "react";
import { brandPages, currentBrand, switchBrandHref, type NavBrand } from "../lib/brand-nav.ts";
import { activeHref } from "../lib/nav.ts";
import { BrandSwitcher } from "./brand-switcher.tsx";
import { NavItems } from "./nav-links.tsx";

/**
 * The menu's brand half, under the workspace's links: the brand switcher, then, on a brand's pages,
 * a section headed with its name listing those pages. The brand open is the one in the URL, so a
 * link to any brand page shows that brand, and the workspace's own pages show none.
 */
export function BrandNav({
  brands,
  client = false,
}: {
  /** The workspace's brands the person can open (listBrands, under RLS). */
  brands: readonly NavBrand[];
  /** A client's menu (ADR 0060): only the pages they may open. */
  client?: boolean;
}) {
  const pathname = usePathname();
  const headingId = useId();
  const brand = currentBrand(pathname, brands);
  const groups = brand ? brandPages(brand.href, client) : [];
  const current = activeHref(pathname, groups.flat());
  return (
    <>
      <BrandSwitcher
        brands={brands}
        current={brand}
        hrefFor={(next) => switchBrandHref(pathname, brand, next)}
      />
      {brand ? (
        <nav aria-labelledby={headingId} className="flex flex-col gap-1.5 text-sm">
          <span id={headingId} className="label-mono truncate px-2.5">
            {brand.name}
          </span>
          {groups.map((items, i) => (
            <Fragment key={i}>
              {i > 0 ? <hr className="mx-2.5 border-border" /> : null}
              <NavItems items={items} current={current} />
            </Fragment>
          ))}
        </nav>
      ) : null}
    </>
  );
}
