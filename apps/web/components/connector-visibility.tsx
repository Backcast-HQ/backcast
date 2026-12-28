import { setConnectorVisibility } from "../app/(app)/w/[slug]/settings/integrations/actions.ts";
import { visibilityNote } from "../lib/app-rows.ts";
import { SwitchForm } from "./action-forms.tsx";

export interface ConnectorVisibilityItem {
  provider: string;
  name: string;
  shown: boolean;
  /** The workspace's connections made with it, which hiding leaves in place. */
  connections: number;
}

/**
 * Whether each of a platform's connectors shows on the workspace's "Add a connection" screens.
 * Owners and admins get a switch per connector, a plain form button that works without
 * JavaScript, as a connection's switches do; everyone else reads the setting as a word.
 */
export function ConnectorVisibility({
  slug,
  items,
  editable,
}: {
  slug: string;
  items: readonly ConnectorVisibilityItem[];
  editable: boolean;
}) {
  return (
    <section aria-label="Show when adding a connection" className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">Show when adding a connection</h3>
      <ul className="flex flex-col gap-3">
        {items.map((item) => {
          const id = `show-${item.provider}`;
          return (
            <li key={item.provider} className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span id={`${id}-label`} className="text-sm font-medium">
                  {item.name}
                </span>
                <span
                  id={`${id}-help`}
                  className={item.shown ? "text-xs text-muted" : "text-xs text-text-2"}
                >
                  {visibilityNote(item.shown, item.connections)}
                </span>
              </div>
              {editable ? (
                <SwitchForm
                  action={setConnectorVisibility}
                  fields={{ slug, provider: item.provider }}
                  name="shown"
                  on={item.shown}
                  labelledBy={`${id}-label`}
                  describedBy={`${id}-help`}
                />
              ) : (
                <span className="shrink-0 text-sm font-medium text-text-2">
                  {item.shown ? "On" : "Off"}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
