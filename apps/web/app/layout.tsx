import "@fontsource-variable/inter";
import "@fontsource/schibsted-grotesk/600.css";
import "@fontsource/schibsted-grotesk/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./globals.css";
import { FocusKeeper } from "@backcast/ui";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { NONCE_HEADER } from "../lib/security-headers.ts";
import { ThemeOnMount } from "../components/theme-on-mount.tsx";
import { THEME_COLORS, THEME_SCRIPT } from "../lib/theme.ts";

export const metadata: Metadata = {
  title: { default: "Backcast", template: "%s · Backcast" },
  description: "Marketing data for Shopify brands and the agencies that serve them.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // This request's nonce (proxy.ts), which the policy needs on every script. Reading it renders
  // each page per request, as nonces require.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    // The theme script sets the `dark` class before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* One tag, without media queries, so the theme script and toggle can set it. */}
        <meta name="theme-color" content={THEME_COLORS.light} suppressHydrationWarning />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-canvas text-text">
        {children}
        <FocusKeeper />
        <ThemeOnMount />
      </body>
    </html>
  );
}
