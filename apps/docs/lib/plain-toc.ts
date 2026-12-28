import type { TOCItemType } from "fumadocs-core/toc";
import { Children, Fragment, createElement, isValidElement, type ReactNode } from "react";

/** A heading's words with any link in it taken out, as the roadmap's versions have. */
function withoutLinks(node: ReactNode): ReactNode {
  return Children.map(node, (child) => {
    if (!isValidElement<{ href?: string; children?: ReactNode }>(child)) return child;
    const inside = withoutLinks(child.props.children);
    return child.props.href === undefined
      ? createElement(child.type, child.props, inside)
      : createElement(Fragment, null, inside);
  });
}

/**
 * The headings for "On this page", each of which is a link to its heading already: a link inside
 * it would be a second, small target in the first one's place, going somewhere else.
 */
export function plainToc(toc: TOCItemType[]): TOCItemType[] {
  return toc.map((item) => ({ ...item, title: withoutLinks(item.title) }));
}
