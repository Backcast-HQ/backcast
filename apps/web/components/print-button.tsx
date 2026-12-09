"use client";

import { Button } from "@backcast/ui";

/** Opens the browser's print dialog, where the report can also be saved as a PDF. */
export function PrintButton() {
  return (
    <Button type="button" variant="secondary" className="h-10" onClick={() => window.print()}>
      Print or save as PDF
    </Button>
  );
}
