/** Next puts a page's title wherever `%s` is, so a name with one in it has it broken up. */
const plain = (name: string) => name.replaceAll("%s", "%\u200bs");

/** Whose app it is, last: Backcast's, a host's frame's (lib/frame-title.ts), or null to leave out. */
const ending = (owner: string | null) => (owner ? ` · ${owner}` : "");

/**
 * The tab titles of the pages under a layout that knows whose they are: "%s · Acme · Backcast". A
 * page that gives no title of its own is just "Acme · Backcast".
 */
export function namedTitle(
  name: string,
  owner: string | null = "Backcast",
): { template: string; default: string } {
  const whose = `${name}${ending(owner)}`;
  return { template: `%s · ${plain(whose)}`, default: whose };
}

/** The same for the page in the layout's own folder, which Next's templates don't reach. */
export function ownTitle(
  page: string,
  name: string,
  owner: string | null = "Backcast",
): { absolute: string } {
  return { absolute: `${page} · ${name}${ending(owner)}` };
}
