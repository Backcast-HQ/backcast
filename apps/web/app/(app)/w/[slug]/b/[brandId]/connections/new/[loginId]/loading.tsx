import { Card } from "@backcast/ui";

/** The picker asks the platform for the login's accounts, which can take a while. */
export default function Loading() {
  return (
    <Card className="flex max-w-xl flex-col gap-2" aria-busy="true">
      <p role="status" className="text-sm text-text-2">
        Asking the platform which accounts this login reaches…
      </p>
    </Card>
  );
}
