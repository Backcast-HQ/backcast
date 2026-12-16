/**
 * Runs `fn` over the items one after another, in order, and returns what each gave. A transaction's
 * queries share one database connection, so they're never started together: `Promise.all` over
 * them asks the client for a query while it's running another, which pg deprecates and pg 9 will
 * refuse.
 */
export async function inOrder<T, R>(
  items: readonly T[],
  fn: (item: T, index: number) => R | Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  for (const [i, item] of items.entries()) out.push(await fn(item, i));
  return out;
}
