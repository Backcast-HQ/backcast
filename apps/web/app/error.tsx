"use client";

import { Button } from "@backcast/ui";
import { ErrorMessage } from "../components/error-message.tsx";

/** A page that failed anywhere else, a workspace's own menu included. */
export default function AppError({ retry }: { retry: () => void }) {
  return (
    <ErrorMessage
      plain
      retry={retry}
      back={
        <Button asChild variant="secondary">
          {/* A plain link, so the app starts afresh rather than from the page that failed. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/">Go to the start page</a>
        </Button>
      }
    />
  );
}
