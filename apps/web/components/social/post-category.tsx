"use client";

// A post's category, set by hand from Top posts (ADR 0052): typed or picked from the field's
// categories, saved as an entry in the field's lookup on post.id, which wins over its rules.
import { Button } from "@backcast/ui";
import { useId, useState, useTransition } from "react";
import { setCategory } from "../../app/(app)/w/[slug]/b/[brandId]/social/actions.ts";

export function PostCategory({
  slug,
  brandId,
  connectionId,
  field,
  postId,
  category,
  handSet,
  choices,
}: {
  slug: string;
  brandId: string;
  connectionId: string;
  field: { key: string; label: string };
  postId: string;
  category: string | null;
  handSet: boolean;
  choices: readonly string[];
}) {
  const id = useId();
  const [value, setValue] = useState(category ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = (next: string | null) =>
    start(async () => {
      const result = await setCategory(slug, {
        brandId,
        connectionId,
        field: field.key,
        postId,
        category: next,
      });
      setError(result.error ?? null);
    });
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save(value.trim() === "" ? null : value.trim());
      }}
    >
      <label htmlFor={id} className="sr-only">
        {field.label} of this post
      </label>
      <input
        id={id}
        list={`${id}-choices`}
        value={value}
        maxLength={200}
        onChange={(e) => setValue(e.target.value)}
        placeholder={field.label}
        className="h-9 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-2.5 text-sm text-text sm:w-40 sm:flex-none"
      />
      <datalist id={`${id}-choices`}>
        {choices.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        Set
      </Button>
      {handSet ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() => {
            setValue("");
            save(null);
          }}
        >
          Use the rules
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="w-full text-xs text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}
