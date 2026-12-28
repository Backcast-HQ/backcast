// A few at a time in this process, so work a plugin asks for never takes the connections and memory
// that pages and syncs need.

/** Turned away: too many were already waiting. */
export class TooManyWaitingError extends Error {
  override readonly name = "TooManyWaitingError";
}

/**
 * Runs at most `size` at a time and the rest in the order they came. With `maxWaiting`, one that
 * would wait behind that many rejects with TooManyWaitingError instead.
 */
export function atMost(size: number, maxWaiting = Infinity) {
  let free = size;
  const waiting: (() => void)[] = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (free > 0) free--;
    else if (waiting.length >= maxWaiting) throw new TooManyWaitingError("too many are waiting");
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await run();
    } finally {
      // The slot passes straight to the next in line, so nobody arriving now takes it first.
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}
