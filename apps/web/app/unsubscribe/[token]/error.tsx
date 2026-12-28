"use client";

import { ErrorMessage } from "../../../components/error-message.tsx";

/** An unsubscribe link's page that failed. Whoever opened it has no account: no way into the app. */
export default function UnsubscribeError({ retry }: { retry: () => void }) {
  return <ErrorMessage plain retry={retry} />;
}
