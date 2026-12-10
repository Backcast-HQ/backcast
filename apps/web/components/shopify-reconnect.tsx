import Link from "next/link";

/**
 * A Shopify connection whose only working logins are sign-ins with a non-expiring token that won't
 * move to an expiring one by itself, before Shopify refuses those from public apps. Shown to owners
 * and admins, who can reconnect; the link names the store for a list of links.
 */
export function ShopifyReconnect({
  href,
  name,
  className = "text-sm text-text-2",
}: {
  href: string;
  /** The store's name: data, shown as text. */
  name: string;
  className?: string;
}) {
  return (
    <p className={className}>
      <Link href={href} className="text-action underline underline-offset-2">
        Reconnect<span className="sr-only"> {name}</span>
      </Link>{" "}
      to keep this store syncing.
    </p>
  );
}
