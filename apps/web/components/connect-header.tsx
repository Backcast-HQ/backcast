import { Button } from "@backcast/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { type ConnectStep, connectStepText } from "../lib/connect-steps.ts";
import { PageHeader } from "./app-shell.tsx";

/**
 * The header of each step of adding a connection: the brand's connections and the step above the
 * title, and Cancel, back to the connections, beside it. The page's title says the step as well, so
 * a screen reader announces it on arriving.
 */
export function ConnectHeader({
  brandName,
  connections,
  step,
  title,
}: {
  brandName: string;
  /** The brand's Connections page, where Cancel goes. */
  connections: string;
  step: ConnectStep;
  title: ReactNode;
}) {
  return (
    <PageHeader
      eyebrow={
        <>
          <Link href={connections} className="underline-offset-2 hover:underline">
            {brandName}: connections
          </Link>
          <span aria-hidden="true"> · </span>
          <span className="whitespace-nowrap">{connectStepText(step)}</span>
        </>
      }
      title={title}
      actions={
        <Button asChild variant="secondary">
          <Link href={connections}>Cancel</Link>
        </Button>
      }
    />
  );
}
