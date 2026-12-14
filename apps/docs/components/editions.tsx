/** The editions a page applies to, from its `editions` frontmatter, as small badges. */
export function Editions({ editions }: { editions?: string[] | undefined }) {
  if (!editions || editions.length === 0) return null;
  return (
    <ul className="tp-editions" aria-label="Editions">
      {editions.map((edition) => (
        <li key={edition} className="tp-edition">
          {edition}
        </li>
      ))}
    </ul>
  );
}
