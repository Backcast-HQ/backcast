"use client";

import { usePathname } from "next/navigation";
import { activeHref, type NavItem } from "../lib/nav.ts";
import { LinkTabs } from "./link-tabs.tsx";

/**
 * The workspace's Settings pages as a row of tabs (kit: Tabs), the same links as a report's tabs.
 * On a phone the row scrolls sideways rather than wrap or squeeze, edge to edge.
 */
export function SettingsTabs({ items }: { items: readonly NavItem[] }) {
  return <LinkTabs label="Settings" items={items} current={activeHref(usePathname(), items)} />;
}
