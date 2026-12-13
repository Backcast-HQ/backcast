"use client";

import { UPGRADING_URL, type UpdateNotice } from "@backcast/core/updates";
import { Alert, Button } from "@backcast/ui";
import { useState } from "react";
import {
  DISMISS_SECONDS,
  DISMISSED_COOKIE,
  SNOOZE_SECONDS,
  SNOOZED_COOKIE,
} from "../lib/update-cookies.ts";

/**
 * Above a workspace's pages, for owners and admins: a newer Backcast release is out. An ordinary
 * one is a quiet notice that can be dismissed for good; one after a security release is a warning
 * that can only be put off until tomorrow, and comes back until the install is upgraded.
 */
export function UpdateBanner({
  notice,
  cookieDomain,
}: {
  notice: UpdateNotice;
  /** With workspace subdomains, the parent domain, so one choice holds on every workspace. */
  cookieDomain?: string | undefined;
}) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  const security = notice.kind === "security";
  const hide = () => {
    const [name, seconds] = security
      ? [SNOOZED_COOKIE, SNOOZE_SECONDS]
      : [DISMISSED_COOKIE, DISMISS_SECONDS];
    const domain = cookieDomain ? `; domain=${cookieDomain}` : "";
    document.cookie = `${name}=${notice.latest}; path=/; max-age=${seconds}; samesite=lax${domain}`;
    setHidden(true);
    // The button goes with the notice: focus moves to the page's heading, not to the body.
    const heading = document.querySelector<HTMLElement>("main h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  };
  const links = (
    <>
      <a
        href={notice.notesUrl}
        target="_blank"
        rel="noreferrer"
        className="font-semibold underline"
      >
        Release notes
      </a>
      <a href={UPGRADING_URL} target="_blank" rel="noreferrer" className="font-semibold underline">
        How to upgrade
      </a>
    </>
  );
  return (
    <Alert
      tone={security ? "warning" : "info"}
      role="region"
      aria-label={security ? "Security update" : "Update available"}
      className="mb-6"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <p>
          {security ? (
            <>
              <strong className="font-semibold">
                Security release: upgrade Backcast to {notice.latest}.
              </strong>{" "}
              A release since {notice.running}, the version you&rsquo;re on, fixes security issues.
            </>
          ) : (
            <>
              <strong className="font-semibold">Backcast {notice.latest} is available.</strong>{" "}
              You&rsquo;re on {notice.running}.
            </>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:ml-auto sm:shrink-0">
          {links}
          <Button type="button" variant="secondary" size="sm" onClick={hide}>
            {security ? "Remind me tomorrow" : "Dismiss"}
          </Button>
        </div>
      </div>
    </Alert>
  );
}
