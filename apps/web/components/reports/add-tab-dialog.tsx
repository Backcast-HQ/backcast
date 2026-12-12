"use client";

import { Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import { useId } from "react";
import { submitted, TemplateGallery, type GalleryChoice } from "./template-gallery.tsx";

/** A tab's name when nothing is typed and it starts blank. */
export const BLANK_TAB_NAME = "New tab";
/** The Blank card's key: any other key is a starter's or a template's. */
export const BLANK_TAB = "blank";

/**
 * "Add tab": the same gallery as New report, for one page. Blank, each starter's tab, then the
 * saved and host page templates under their source; one click on a card adds the tab. The name is
 * optional and defaults to the card's.
 */
export function AddTabDialog({
  disabled,
  describedBy,
  choices,
  onDone,
}: {
  disabled: boolean;
  /** The id of what says why it's off, if it is. */
  describedBy?: string | undefined;
  /** The starters' tabs, then templates under their source. Blank is added first. */
  choices: readonly GalleryChoice[];
  /** The name typed, or the card's; and the card's key, or null for Blank. */
  onDone: (name: string, key: string | null) => void;
}) {
  const id = useId();
  const cards: GalleryChoice[] = [
    {
      key: BLANK_TAB,
      name: "Blank",
      description: "An empty tab, to build from scratch.",
      thumbnail: { blocks: [], pages: 1 },
    },
    ...choices,
  ];
  return (
    <Modal
      title="Add a tab"
      description="Pick what it starts with. Its modules are yours to change."
      className="w-[min(880px,calc(100vw-32px))]"
      trigger={(open) => (
        <Button
          size="sm"
          variant="secondary"
          onClick={open}
          disabled={disabled}
          aria-describedby={describedBy}
        >
          Add tab
        </Button>
      )}
    >
      {(close) => (
        <form
          className="flex flex-col gap-4"
          aria-label="Add a tab"
          onSubmit={(e) => {
            e.preventDefault();
            const key = submitted(e.nativeEvent);
            const card = cards.find((c) => c.key === key);
            if (!card) return;
            const typed = String(new FormData(e.currentTarget).get("name") ?? "").trim();
            const fallback = card.key === BLANK_TAB ? BLANK_TAB_NAME : card.name;
            onDone(typed || fallback, card.key === BLANK_TAB ? null : card.key);
            close();
          }}
        >
          <Field
            id={`${id}-name`}
            label="Tab name"
            help="Optional: leave it empty to use the name of what you pick."
          >
            <Input
              id={`${id}-name`}
              name="name"
              maxLength={120}
              autoComplete="off"
              aria-describedby={`${id}-name-help`}
            />
          </Field>
          <TemplateGallery choices={cards} builtIn="Start with" />
          <ModalButtons onCancel={close}>{null}</ModalButtons>
        </form>
      )}
    </Modal>
  );
}
