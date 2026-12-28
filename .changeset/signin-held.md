---
"@backcast/auth": minor
"@backcast/plugin-api": patch
"@backcast/docs": patch
---

A Google or Microsoft sign-in for an address that already has an account can be held, for fifteen
minutes and in the one browser, until the person enters the account's password or shows the address is
theirs (ADR 0065). Off until the page for it is there. Better Auth's own routes for linking and
unlinking a provider, changing an address and resetting a password answer 404, and a sign-in that was
under way when the way in it used was taken away gets no session.

A Microsoft account whose address Microsoft doesn't vouch for no longer makes an account by itself,
whatever a plugin's `auth.allowSocialSignUp` says: the rule is asked only once the address is proven,
so its `emailVerified` is always true. An address from a provider that lowercasing would turn into
another one is refused.
