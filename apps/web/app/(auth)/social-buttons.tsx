import { Button } from "@backcast/ui";
import type { SocialProvider } from "../../lib/auth.ts";
import { signInWith } from "./actions.ts";
import { LastUsed } from "./last-used.tsx";

const LABELS: Record<SocialProvider, string> = {
  google: "Continue with Google",
  microsoft: "Continue with Microsoft",
};

/** One button per sign-in provider the install offers, then a divider before the password form. */
export function SocialButtons({
  providers,
  next,
  or = "a password",
}: {
  providers: readonly SocialProvider[];
  next?: string;
  /** What the form under them asks for. */
  or?: string;
}) {
  if (providers.length === 0) return null;
  return (
    // Far enough apart for "Last used" to sit above one without touching the other.
    <div className="flex flex-col gap-5">
      {providers.map((p) => (
        <form key={p} action={signInWith.bind(null, p)}>
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <LastUsed way={p}>
            <Button
              type="submit"
              variant="secondary"
              className="h-auto min-h-10 w-full py-2 whitespace-normal"
              aria-describedby={`last-used-${p}`}
            >
              {LABELS[p]}
            </Button>
          </LastUsed>
        </form>
      ))}
      <p className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
        or with {or}
      </p>
    </div>
  );
}
