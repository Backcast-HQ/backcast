import { Alert } from "@backcast/ui";
import { appNeeds } from "../lib/app-models.ts";

/**
 * What a connector needs of its platform app beyond the platform's other connectors (ADR 0052,
 * section 6), with a link to setting it up: a LinkedIn app with the Community Management API for
 * LinkedIn Pages. Nothing for a connector that needs nothing more.
 */
export function AppNeedsNote({ provider, className }: { provider: string; className?: string }) {
  const needs = appNeeds(provider);
  if (!needs) return null;
  return (
    <Alert tone="info" className={className}>
      {needs.text}{" "}
      <a href={needs.href} className="text-action underline underline-offset-2">
        How to set up the app
      </a>
    </Alert>
  );
}
