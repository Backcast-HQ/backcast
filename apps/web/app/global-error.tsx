"use client";

import "./globals.css";
import { ErrorMessage } from "../components/error-message.tsx";
import { ThemeOnMount } from "../components/theme-on-mount.tsx";

/**
 * When the root layout itself fails, this stands in for the whole document. It can't carry the
 * theme script, whose nonce only the server knows, so ThemeOnMount applies it.
 */
export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-canvas text-text">
        <title>Something went wrong · Backcast</title>
        <ErrorMessage plain retry={retry} />
        <ThemeOnMount />
      </body>
    </html>
  );
}
