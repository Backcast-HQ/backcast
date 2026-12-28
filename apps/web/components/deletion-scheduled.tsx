"use client";

import { Alert, Button, Card } from "@backcast/ui";
import { removeFromWorkspace } from "../app/(app)/w/[slug]/settings/members/actions.ts";
import {
  cancelDeletionAction,
  type DeletionState,
} from "../app/(app)/w/[slug]/settings/workspace/actions.ts";
import { RemoveForm } from "./member-controls.tsx";
import { useFormAction } from "../lib/use-action.ts";

/**
 * What every page of a workspace scheduled for deletion shows instead of itself (ADR 0039): when
 * it goes and who asked; Cancel deletion for owners, and Leave for everyone else.
 */
export function DeletionScheduled({
  slug,
  name,
  when,
  byHost,
  owner,
  userId,
}: {
  slug: string;
  name: string;
  /** The deletion's date, already in words. */
  when: string;
  /** A host asked for it, not an owner. */
  byHost: boolean;
  owner: boolean;
  userId: string;
}) {
  return (
    <Card className="flex max-w-xl flex-col gap-3">
      <h1 className="font-display text-xl font-bold">{name} is scheduled for deletion</h1>
      <p className="text-sm text-text-2">
        {byHost ? "The service hosting it" : "An owner"} asked to delete this workspace. It will be
        deleted on <strong className="font-semibold text-text">{when}</strong>, with every brand,
        connection, report and target in it and all its data. Until then it&apos;s locked: nothing
        syncs, and its pages, API keys and share links are closed.
      </p>
      {owner ? (
        <CancelDeletion slug={slug} />
      ) : (
        <>
          <p className="text-sm text-text-2">Only an owner can cancel it.</p>
          <RemoveForm
            action={removeFromWorkspace.bind(null, slug, userId)}
            self
            name=""
            id="locked-leave"
          />
        </>
      )}
    </Card>
  );
}

function CancelDeletion({ slug }: { slug: string }) {
  const { state, pending, form } = useFormAction<DeletionState>(cancelDeletionAction, {
    repeatable: true,
    moved: "Deletion canceled.",
  });
  return (
    <form {...form} className="flex flex-col gap-2">
      <input type="hidden" name="slug" value={slug} />
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <div>
        <Button type="submit" pending={pending}>
          {pending ? "Canceling…" : "Cancel deletion"}
        </Button>
      </div>
    </form>
  );
}
