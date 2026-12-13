import { Card } from "@backcast/ui";

/** Any link that won't open, whatever the reason: it says nothing about which. */
export function Spent() {
  return (
    <Card className="flex flex-col gap-3 p-5 sm:p-6">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Link not valid</h1>
      <p className="text-sm text-text-2">
        This link has expired or was already used. Ask for a new one.
      </p>
    </Card>
  );
}
