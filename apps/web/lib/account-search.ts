// Narrowing a long list of platform accounts as someone types. Runs in the browser.

export interface SearchableAccount {
  id: string;
  name: string;
  detail: string;
}

/** Lower case, with the separators people type or leave out of IDs (123-456-7890) dropped. */
function fold(text: string): string {
  return text.toLowerCase().replace(/[\s\-_./:]+/g, "");
}

/**
 * Whether an account matches what's typed: every word of it, in any order, somewhere in the
 * account's name, ID or detail. An empty search matches everything.
 */
export function matchesAccount(account: SearchableAccount, query: string): boolean {
  const words = query.trim().split(/\s+/).map(fold).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fold(`${account.name} ${account.id} ${account.detail}`);
  return words.every((w) => haystack.includes(w));
}

/** Lists longer than this get a search box. */
export const SEARCH_FROM = 6;
