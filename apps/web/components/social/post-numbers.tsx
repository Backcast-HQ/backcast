// One post's numbers at the age chosen (ADR 0052): views, engagements, engagement rate and reach,
// each "No value" when the post is younger than the age or wasn't read that day.
import { formatValue } from "@backcast/ui";
import type { PostView } from "../../lib/social-posts.ts";

export function PostNumbers({
  post,
  age,
  hasReach,
  currency,
  locale,
}: {
  post: PostView;
  age: number;
  hasReach: boolean;
  currency: string;
  locale?: string | undefined;
}) {
  const count = (v: string | null) => formatValue(v, { unit: "count", currency, locale });
  const items = [
    { label: "Views", value: count(post.views) },
    { label: "Engagements", value: count(post.engagements) },
    {
      label: "Engagement rate",
      value: formatValue(post.rate, { unit: "percent", currency, locale }),
    },
    ...(hasReach ? [{ label: "Reach", value: count(post.reach) }] : []),
  ];
  return (
    <dl
      className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4"
      aria-label={`At ${age === 1 ? "1 day" : `${age} days`}`}
    >
      {items.map((item) => (
        <div
          key={item.label}
          className="flex min-w-0 justify-between gap-2 sm:flex-col sm:justify-start"
        >
          <dt className="text-text-2">{item.label}</dt>
          <dd className="font-mono text-text tabular-nums">{item.value ?? "No value yet"}</dd>
        </div>
      ))}
    </dl>
  );
}
