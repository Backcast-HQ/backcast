import Link from "next/link";

/**
 * A Shopify sign-in that still holds a non-expiring token, before Shopify refuses those from
 * public apps. Owners and admins get the link; everyone else reads the same words.
 */
export function ShopifyReconnect({ href }: { href: string | null }) {
  return (
    <p className="text-sm text-text-2">
      {href ? (
        <Link href={href} className="text-action underline underline-offset-2">
          Reconnect
        </Link>
      ) : (
        "Reconnect"
      )}{" "}
      to keep this store syncing.
    </p>
  );
}
