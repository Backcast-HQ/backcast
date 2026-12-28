"use client";

import { ErrorMessage } from "../../../components/error-message.tsx";

/** A share link's page that failed. Its reader has no account, so there's nowhere else to send them. */
export default function SharedLinkError({ retry }: { retry: () => void }) {
  return <ErrorMessage plain retry={retry} />;
}
