"use client";

import { Icon } from "@backcast/ui";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/** Where the sidebar takes over (Tailwind's `lg`). */
const SIDEBAR_QUERY = "(min-width: 1024px)";

/**
 * The phone menu: a modal <dialog>, so focus stays inside, Escape closes it and the page behind is
 * inert. It closes when a link in it is followed (even to the current page), when the page
 * changes, and when the window grows wide enough for the sidebar, which would otherwise leave an
 * invisible modal holding the page inert.
 */
export function MobileNav({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    dialog.current?.close();
  }, [pathname]);

  useEffect(() => {
    const query = matchMedia(SIDEBAR_QUERY);
    const onChange = () => {
      if (query.matches) dialog.current?.close();
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return (
    <>
      <button
        type="button"
        aria-label="Open menu"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        className="flex size-11 items-center justify-center rounded-md text-text hover:bg-ghost-hover"
      >
        <Icon name="menu" size={22} />
      </button>
      <dialog
        ref={dialog}
        aria-label="Menu"
        onClick={(e) => {
          const target = e.target as Element;
          // A click on the backdrop (the dialog itself, outside the panel), or on a link.
          if (target === e.currentTarget || target.closest("a")) e.currentTarget.close();
        }}
        className="m-0 ml-auto h-dvh max-h-dvh w-[min(320px,88vw)] max-w-none bg-transparent p-0 text-text backdrop:bg-black/40"
      >
        {/* At least the dialog's height, and taller with its content (the dialog scrolls), so the
            background never stops partway down a long menu. */}
        <div className="flex min-h-full flex-col gap-5 border-l border-border bg-sidebar px-3.5 py-4">
          <div className="flex justify-end">
            <button
              type="button"
              aria-label="Close menu"
              onClick={() => dialog.current?.close()}
              className="flex size-11 items-center justify-center rounded-md hover:bg-ghost-hover"
            >
              <Icon name="close" size={22} />
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}
