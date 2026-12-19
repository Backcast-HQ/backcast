"use client";

// Which kinds of flag a person shows (ADR 0053), one choice per place (the Overview, ad views, the
// Posts tab, other reports), shared by every chart there and kept in this browser. A browser that
// keeps nothing starts from the place's defaults every time.
import { useCallback, useSyncExternalStore } from "react";
import { defaultGroups, FLAG_GROUPS, type FlagGroup, type FlagPlace } from "../../lib/flags.ts";

type Groups = Record<FlagGroup, boolean>;

const KEY = (place: FlagPlace) => `backcast.flags.${place}`;
const listeners = new Set<() => void>();
const cache = new Map<FlagPlace, { raw: string | null; value: Groups }>();
const defaults = new Map<FlagPlace, Groups>();
/** The place's defaults, one object per place, as React wants a server snapshot. */
const defaultsOf = (place: FlagPlace): Groups => {
  let value = defaults.get(place);
  if (!value) {
    value = defaultGroups(place);
    defaults.set(place, value);
  }
  return value;
};

function read(place: FlagPlace): Groups {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(KEY(place));
  } catch {
    raw = null;
  }
  const hit = cache.get(place);
  if (hit && hit.raw === raw) return hit.value;
  const value = { ...defaultGroups(place) };
  if (raw) {
    try {
      const saved = JSON.parse(raw) as Partial<Record<string, unknown>>;
      for (const g of FLAG_GROUPS) if (typeof saved[g] === "boolean") value[g] = saved[g];
    } catch {
      // A value from elsewhere: the defaults.
    }
  }
  cache.set(place, { raw, value });
  return value;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = () => listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The place's shown kinds, and a setter every chart there follows. */
export function useFlagGroups(place: FlagPlace): [Groups, (group: FlagGroup, on: boolean) => void] {
  const groups = useSyncExternalStore(
    subscribe,
    () => read(place),
    () => defaultsOf(place),
  );
  const set = useCallback(
    (group: FlagGroup, on: boolean) => {
      const next = { ...read(place), [group]: on };
      try {
        window.localStorage.setItem(KEY(place), JSON.stringify(next));
      } catch {
        // Not kept: this page still follows it below.
      }
      cache.set(place, { raw: JSON.stringify(next), value: next });
      for (const l of listeners) l();
    },
    [place],
  );
  return [groups, set];
}
