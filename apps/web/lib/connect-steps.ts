// The steps of adding a connection, the same for every platform: pick it, sign in or paste, then
// pick accounts (or, for Sheets and CSV, the tab or file). "Connect Google" is step two for several
// Google products at once, and its account page step three.

export type ConnectStep = 1 | 2 | 3;

export const CONNECT_STEPS = 3;

/** "Step 2 of 3", as the page shows it. */
export function connectStepText(step: ConnectStep): string {
  return `Step ${step} of ${CONNECT_STEPS}`;
}

/**
 * The page's title with its step, as a screen reader announces it on arriving: "Pick Klaviyo
 * accounts, step 3 of 3".
 */
export function connectStepTitle(title: string, step: ConnectStep): string {
  return `${title}, step ${step} of ${CONNECT_STEPS}`;
}
