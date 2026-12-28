import { Button } from "@backcast/ui";
import type { SocialProvider } from "../../lib/auth.ts";
import { signInWith } from "./actions.ts";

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
    <div className="flex flex-col gap-2.5">
      {providers.map((p) => (
        <form key={p} action={signInWith.bind(null, p)}>
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <Button type="submit" variant="secondary" className="h-10 w-full">
            {LABELS[p]}
          </Button>
        </form>
      ))}
      <p className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
        or with {or}
      </p>
    </div>
  );
}
