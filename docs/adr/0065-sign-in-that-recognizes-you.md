# 0065. Sign-in that recognizes you

- Status: Accepted (2026-12-27)
- Amends: [0007](0007-auth.md): when Google or Microsoft joins an account made with a password, and
  the first ways to change or reset one. [0063](0063-white-label-frame-and-custom-domains.md): a new
  password ends the sign-ins on every host. [0064](0064-saml-sign-in.md): an account made by an
  identity provider can get a sign-in of its own.
- Date: 2026-12-27

## Context

Someone makes an account with a password, forgets that weeks later, and presses Continue with
Google. Good products see that it's the same person. Ours turned them away unless the address had
been confirmed by email, which is off by default, so nearly always. And nobody could change or reset
a password anywhere: a forgotten one was the end of the account.

The refusal had a reason. **Whoever made a password account may not own its address.** An invitation's
link is shown to the person who sends it, so holding it proves nothing: an inviter can make the
account themselves. If Google simply joined such an account, its owner would share it with someone
who knows the password. So joining has to settle who the account belongs to first.

Three kinds of proof come up here, and they aren't the same:

| Proof                                                                   | What it shows                        |
| ----------------------------------------------------------------------- | ------------------------------------ |
| The account's password                                                  | this person made or uses the account |
| Google or Microsoft **vouches** for the address, or a link mailed to it | this person owns the address         |
| Google or Microsoft names an address without vouching for it            | nothing about the address            |

Google vouches with `email_verified`. Microsoft vouches only with `xms_edov` (ADR 0007): without it,
an administrator of any Microsoft tenant can put anyone's address on an account of their own.

An address is **confirmed** once its owner has shown it's theirs (`users.email_verified`).

## Decision

### The rule

**The owner of the address owns the account.** A password alone never proves the address, and the
address's owner never has to know a password somebody else may have chosen.

### Signing in with Google or Microsoft

What happens when the provider's sign-in isn't on an account yet:

| The provider  | The address here                                | What happens                                                            |
| ------------- | ----------------------------------------------- | ----------------------------------------------------------------------- |
| vouches       | no account                                      | as before: the sign-up rules decide                                     |
| vouches       | an account, confirmed                           | joined and signed in, and they're told in a toast                       |
| vouches       | an account with a password, never confirmed     | **held**: a page says they already have an account, with two ways on    |
| vouches       | an account an identity provider made (ADR 0064) | **held**: the same page, with one way on: continue                      |
| doesn't vouch | an account, or none                             | **held**: one page, the same for both: the password, or a link by email |

Google and Microsoft on one account, both vouching, is the second row.

**The two ways on**, when the provider vouches:

- **Enter the password once.** Both ways in work from then on, and the address counts as confirmed.
  Nothing else changes: the same person has shown both proofs.
- **"I don't remember it."** The account is theirs, so they take it over (below).

**When it doesn't vouch**, only two things join them, never the provider's word:

- **the password.** The address doesn't become confirmed by it. Where the install asks people to
  confirm their address and this one never was, the password isn't enough, as at sign-in.
- **a link mailed to the address**, which proves it. It has to be opened in the browser that asked:
  otherwise someone could start with an address that isn't theirs and wait for its owner to click.
  After it the address is proven, and the table above goes on from there: with no account, the
  sign-up rules are asked, told that the address is proven. Where email isn't set up, there's only the
  password.

**A provider that doesn't vouch never makes an account by itself**, whatever a host's
`allowSocialSignUp` says: it's asked only once the address is proven. Otherwise the one page would
give way to an account for an address that has none, and anyone could take a free address.

**An address that turns into another is refused.** Some characters outside ASCII become ASCII letters
when lowercased or normalized (the Kelvin sign becomes `k`), so a provider vouching for one address
would be read as vouching for another.

### What confirms an address

Confirming opens the account to Google and Microsoft without another
question, so **an address is never confirmed while an old password goes on working, unless that
password was given at the same time.** Only these confirm one:

- the password **and** proof of the address together: on the held page, or on the page an emailed
  confirmation link opens (below);
- a takeover, or a new password set with a mailed link: the old password is gone;
- Google or Microsoft vouching, when the account has no password at all;
- an identity provider's sign-in in a browser already signed in to that very account (ADR 0064): both
  proofs again.

So a Google or Microsoft sign-in that's already on an unconfirmed account with a password signs in, and
adding one from the account page adds it, but neither confirms anything. Better Auth would confirm it
there by itself; a hook stops that.

**The confirmation link** (`BACKCAST_EMAIL_VERIFICATION`) used to confirm on a click. Anyone could make
an account with someone else's address and have the owner, clicking what landed in their inbox, make
that person's password work. Now the link opens a page and changes nothing. The page says which
address, and when the account was made, and has two ways on:

- **enter the account's password**, which confirms it. People typed it straight after the link anyway,
  so it's no extra step;
- **"I didn't make this account, or I don't remember the password."** Opening the link proved the
  address, so they may set a password of their own, exactly as with a reset. Or they do nothing: the
  account stays unconfirmed, and can't be used with its password.

The link works until the address is confirmed, for a day at most. Its token is in the fragment.

### Taking an account over

Used by "I don't remember it", and by a reset when the address was never confirmed. In one
transaction, with the account's row locked:

1. every other way in goes: the old password, and any Microsoft or Google sign-in on it;
2. **every sign-in ends**, of every kind: full ones, the ones made from them on workspaces' hosts and
   custom domains (ADR 0063), an identity provider's (ADR 0064), and any on its way to one;
3. held attempts and reset links end;
4. **what opens a workspace without a sign-in is revoked**, in every workspace: API keys, share links
   and unanswered invitations the account made. Before anything happens, the person is shown each key
   and link by name and may keep the ones they recognize. The box to keep one starts off.
   Invitations always go: sending one again is easy;
5. the address is confirmed, and the new way in is added.

Then a new session starts, and the owner can set a password.

Keeping is offered because most people here are one person: an install that doesn't confirm addresses,
someone who forgot their own password, and links their clients use every day. Turning everything off
without asking would break those for the sake of the rare case. Keeping without asking would leave the
rare case a key that reads the workspace for good.

**What this can't undo** is what the account did while someone else had it: people they let in who
already accepted, workspace settings (an AI provider's address, say), a platform they connected. The
page says so in a sentence and names the workspaces, and the audit log has the rest. A link a plugin
made (ADR 0059) isn't the account's, and stays. A host's staff session as the member (ADR 0030) is
the host's, and stays.

Something an attacker's request had already begun when the takeover committed can still finish. That's
the length of one request, and the key it makes shows in the workspace's list.

### The held attempt

`held_sign_ins`: what the provider said, for fifteen minutes, once, for one browser.

- The browser has 32 random bytes in a cookie: `HttpOnly`, `SameSite=Lax`, and with the `__Host-`
  prefix over https, so no other host can plant one. The database has the SHA-256. **Nothing is in the
  page's address**, so there's nothing to leak or pass on.
- It holds the provider, its id for the person, the address and name, whether **the provider vouched**,
  whether **the address has been proven** (by that or by the mailed link), and where to go after. It doesn't say whether there's an account: that's looked up when it's used, under a lock, so
  the answer is never out of date. No tokens from the provider are kept.
- Five wrong passwords end it. The form counts against sign-in's own limits too, so starting again
  gives no more guesses at an account.
- What's on the page about the account (that it has a password, the keys and links) is read only once
  the provider vouches or the mailed link has been opened.
- The mailed link has a token of its own. Opening it changes nothing: a button does.

### Forgot your password

- Sign-in links to it. It takes an address and always gives one answer: if there's an account, a link
  is on its way.
- **The answer is sent before the address is looked up**, and the rest happens after it. So neither
  its words, its status nor its time can depend on the account.
- **One limit is said**, and it counts every address alike: a client may ask 20 times in 15 minutes.
  Without a trusted proxy to say who's asking (`BACKCAST_TRUSTED_PROXY_HOPS`) there's no client to
  count, and it isn't there.
- **Two are only logged**, since they count real emails and so would tell who has an account:
  - **one address is sent a link only while fewer than three it was sent still work.** So whenever one is
    held back, three that work are in its owner's mailbox;
  - how many different addresses the install mails in an hour, 200. An address counts once however
    often it's asked for, so a few known accounts can't use it up.
- **An address is never sent more than 15 in half an hour**, and its owner is never without a link that
  works. Someone who knows the password can end the links by changing it, and ask for more. So a change on
  the account page may end links that work **four times in half an hour**, and is refused after that until
  they run out; with none to end, there's no such limit. A link sent in the last half hour either still
  works, and there are three of those at most, or was ended by one of the four, which ended three each
  at most. That's 15 without counting them, so the count (which is there too) never holds back a link
  the owner needs. What it costs: someone who has just asked for links can change how they sign in
  only four times in half an hour, and the page tells them to use one of the links. That goes for
  removing a Microsoft that never vouched too: it's a known delay, and accepted, since letting that one
  through would let the emails past fifteen, and one of the links removes it at once.
- The links themselves are the count, under the account's lock: ended ones are kept until they would have
  run out, and one that couldn't be emailed is taken back.
- **The link** is 32 random bytes, stored as a SHA-256 in `password_resets`, good once and for 30
  minutes. It's in the address's **fragment** (`/reset-password#...`), which browsers send to no server
  and in no referrer. The page asks the server what it's for; only posting a new password spends it,
  so a mail scanner that opens links uses nothing up.
- A second request leaves the first link working, or anyone could keep killing the owner's link.
- **The new password** ends every sign-in of every kind, confirms the address, ends the account's
  other links, and is told to the owner by email. An address never confirmed before is a takeover, as
  above. The person then signs in: the link itself signs nobody in, or an attacker could mail someone
  a link into the attacker's own account.
- A confirmed account's keys and links stay, as elsewhere. The email says to check them.
- It works for anyone with an account: clients, invited people, and someone who only ever used Google,
  who gets a first password.
- **Without email** the page says to ask whoever runs the install.

**`backcast reset-password <email>`** prints a link for the server's operator to pass on. That link
proves nothing about the address, so it doesn't confirm it and nobody takes anything over: it sets the
password and ends every sign-in. Anyone who can run it can already read the database.

### Ways to sign in

The account page lists password, Google and Microsoft: which are on, and buttons to add, change and
remove. All of these are checked where the change is made, not only on the page:

- a **full sign-in in the last 15 minutes**, the rule for deleting a workspace (ADR 0039). So a
  session held to one workspace, on a custom domain or from an identity provider, can't reach any of
  it, and neither can a host's staff viewing as someone;
- never the last way that works. One this install no longer offers doesn't count, nor does a password
  whose address still has to be confirmed;
- **changing or removing the password asks for it**, with the reset beside it for someone who forgot.
  So a session stolen a moment ago can't put the owner's password out. A first password needs only
  the recent sign-in;
- **removing the password takes a Microsoft that never vouched with it**, as changing it does, or removing
  it and setting another would leave one behind. When nothing else would be left, it's refused, and the
  page says to add another way first;
- changing or removing one ends every sign-in, this one too, and starts a new one in its place: a
  copy of the old cookie is worth nothing. The new one is as old as the one it replaces, so changing
  things doesn't keep a sign-in recent. Adding one ends none;
- Google and Microsoft are added only for the same address and when they vouch. Microsoft without
  `xms_edov` goes the held way.

Better Auth's own routes for the same things (`/link-social`, `/unlink-account`, `/change-email`,
`/request-password-reset`, `/reset-password`) answer 404, like the password ones: they know none of
these rules.

### A provider that didn't vouch

Microsoft joined without vouching is marked (`accounts.unvouched`), whether the password or a mailed
link joined it. It signs in like any other, and the account page says what it is. But **a new password
removes it, however the password is set**: a reset, the operator's link, or a change on the account
page. Otherwise someone who once learned the password, or once got into the mailbox, could add a
Microsoft account of their own and still be in after the owner's reset. The person is told, and can
add theirs again. A first password isn't a change, and removes nothing: whoever signed up through
such a Microsoft account has only that. The mark goes as soon as Microsoft does vouch.

### Accounts made by an identity provider

They have no way in of their own and an unconfirmed address (ADR 0064). **Google, Microsoft or a reset
may give them one**, on the proof every other account needs: the provider vouches, or the link was
opened in the mailbox. It's the mailbox's owner who gets in, never the identity provider's word.

- The other way round, an identity provider can't add an account that has a way in of its own to a
  workspace, confirmed or not, until its owner has signed in to it once (ADR 0064). That goes for an
  account a provider made too, once it gets a password or Google. **A reset is the way through** for
  someone who forgot that password, and for someone whose address a stranger registered first. For the
  second it's a takeover, so everything the stranger had ends before the account can join anything. The
  page that refuses them links to it, and brings them back to their organization's sign-in after.
- Nothing is revoked, since no one ever held a password to it: what's there was made in the customer's
  own workspace, through its own provider.
- **`requireSso` holds either way.** It's asked where a workspace opens, about how this session came
  in, and a password or Google is never the provider. The owners' exception is as before.
- **Where a workspace offers its provider but doesn't require it**, someone cut off at the provider can
  come back with a password while they can still read their mail, as anyone who had a password always
  could. A customer who wants the provider to be the end of it requires it, or removes the member.

### Last used

Sign-in marks the button used last in this browser. It's kept in the browser only, and only the
method: never the address. The server neither reads nor writes it.

### The failed sign-in

It can't say "this one uses Google": that tells anyone who asks who has an account. So there's one
message for every failed sign-in, and it suggests the buttons and the reset.

### Records and email

In the audit log (ADR 0061) of each of the person's workspaces that keeps one, with address and
browser: `auth.password_changed`, `auth.way_added`, `auth.way_removed`, `auth.account_claimed`, and each
key, link and invitation revoked, saying why. Asking for a reset isn't logged: nobody has shown who
they are.

Where email is set up, the owner is told of every change. If it wasn't them, the reset is the way back.

### Where we go around Better Auth, and why

| What                         | Better Auth's own                                                                                  | Ours                                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Joining a confirmed account  | `handleOAuthUserInfo`, with `requireLocalEmailVerified` and no trusted provider                    | **used as it is**                                                                 |
| Adding from the account page | `linkSocialAccount`: state, PKCE, that the session is alive when the provider answers              | **used as it is**, called in process, after our check for a recent sign-in        |
| A refused join               | sends the browser away with `account_not_linked`, and keeps nothing                                | a hook after the callback holds the attempt                                       |
| The reset                    | keeps the token as it is in `verifications`, waits for the email to go, ends only its own sessions | hashed, detached, every kind of session, and the takeover in the same transaction |
| Writing the change           | one statement at a time, not in a transaction with our tables                                      | one transaction of ours, on `accounts`, `sessions` and `users`                    |
| Hashing a password           | `password.hash` and `password.verify`                                                              | **used as it is**                                                                 |
| Starting the session         | `createSession` and `setSessionCookie`, in an endpoint only the server can call                    | **used as it is**, after our transaction                                          |

### A sign-in that began before the change

Checking a password takes time. Someone who has the old one could start signing in, have it checked,
and get a session just after the owner's change ended them all. So after any session is made, what it
came from is looked at again: the password must still match, and Google's or Microsoft's sign-in must
still be on the account. If not, the session is deleted and the sign-in fails. Together with the lock
on the account's row, a session either exists when the change deletes them, or is made after it and is
caught here.

## Threats

- **Someone registered another person's address first.** A vouched sign-in never joins silently. The
  owner takes the account over, and every way in, session, key, link and invitation from before ends.
  Hoping the owner types a password for them gets nowhere: the owner's isn't the account's. Nor does
  having them click a confirmation email: a click confirms nothing.
- **A provider that doesn't vouch**, such as an attacker's own Microsoft tenant. It shows nothing and
  joins nothing without the password or the mailed link, and the link works only in the browser that
  asked. Joined with a stolen password, or a moment in the mailbox, to outlast the owner's reset, it's
  marked, and any new password removes it.
- **A leaked reset link.** It works for 30 minutes, once, and is in a fragment. Whoever reads the
  mailbox owns the account by our rule. The owner is told by email of the change.
- **A replayed one.** It's spent in the transaction that sets the password, under the account's lock:
  of two at once, one wins.
- **Learning who has an account:**
  - _by the answer or status_: one answer for every address, on the reset and on the page for a
    provider that doesn't vouch;
  - _by timing_: the reset answers before it looks. A held password attempt hashes the password
    whether there's an account or not;
  - _by email_: none goes to an address with no account, which only its owner could tell;
  - _by a limit_: the one that's shown counts every address alike, and those that count real emails
    are never shown.
- **Keeping the owner from a reset** by asking first. A client's asks count only against itself, and
  while the cap on an address's emails holds one back, links already in the mailbox work, and whoever knows
  the password can end them only so often.
- **Session fixation across the trip to the provider.** Better Auth's state cookie ties the answer to
  the browser that asked. Ours ties the held attempt to it, and `__Host-` keeps another host from
  planting one. The session at the end is always a new one.
- **Being signed in to an attacker's account.** A reset link signs nobody in, and a held attempt is
  worth nothing without its cookie.
- **Taking an account over by the reset when `requireSso` is on.** The reset gives a full sign-in, and
  that workspace doesn't open to one. Owners are the exception ADR 0064 made, so an owner's mailbox is
  worth what their password was.
- **Guessing a password on the held page.** Five tries, and sign-in's own limits for the account.
- **A stolen session changing how the owner signs in.** A recent sign-in, the current password to
  change or remove it, a new session for the owner that the thief's copy isn't, an email, and the log.

**What we accept:**

- Google says `email_verified` for a Google account made with a work address, and goes on saying it
  after the person has left the job and the address belongs to someone else. We take its word, as
  sign-up by invitation already does.
- **An account made with an address that isn't the person's own belongs to whoever owns that address.**
  Someone who set up an install with a made-up or mistyped address can lose it to that address's owner.
  The docs say to use a real one.

## Consequences

- People are recognized, and a forgotten password isn't the end of an account.
- Two more tables hold secrets by hash, for minutes: `held_sign_ins` and `password_resets`. They're a
  person's and not a workspace's, so they have no `workspace_id`; like `sessions` (0003) and
  `setup_code` (0118), only `backcast_system` reaches them.
- `backcast_system` may now revoke share links, which it could only read.
- We depend on what Better Auth's callback says when it refuses (`account_not_linked`,
  `unable_to_create_user`, `unable_to_link_account`). The tests run its real callback and fail if that
  changes.
- Anyone who adds a way to sign in must add it to the list of ways, or "never the last one" is wrong.

## Amended at build

1. **The confirmation page signs the person in.** They've just typed the password, so asking again at
   sign-in would be the same question twice. It's their password that does it and not the link, so
   nobody can mail someone a link into an account that isn't theirs.
2. **Not every page here is `no-referrer`.** With it, a browser sends `Origin: null` with a form posted
   without JavaScript, and Next refuses the action. The pages an emailed link opens have it. The held page
   and the one that asks for a link are `same-origin`: neither has a secret in its address.
3. **Someone new, whose provider doesn't vouch, is held as well,** and makes their account from the page
   the mailed link opens, once the sign-up rules agree. Until then nothing says there was no account.
4. **An action is refused on any host but the shared one before Next passes it on.** Next posts an action
   its page doesn't have to the page that has it, at the server's own address, where a custom domain or a
   workspace's host can't be told from the shared one. `proxy.ts` marks what it sees on the shared host with
   a secret of the process's own, which Next copies, and refuses one passed on without it. That goes for
   every action that relies on the host, not only these.
5. **An action that starts a new session draws its page with the new cookie.** Next gives that page the
   request's old headers, so the account page would find no session: `signInHeaders()` reads the jar.
6. **A new password also ends what names an address and not a user**: an identity provider's answer that
   hasn't been used yet (ADR 0064), and a Google or Microsoft sign-in held for proof, whether its mailed
   link has been opened or not. Ending what a user has would miss them, and someone who once read the
   mailbox could still finish one.
7. **A password set since a confirmation link was mailed ends the link**, an operator's included.
8. **An account with no way in, that no identity provider made, is taken over** and not just joined:
   somebody made it. `users.made_by_provider` says which.
9. **A change that Postgres ends to break a deadlock runs again**, once (`retryDeadlock`). An identity
   provider's sign-in holds the browser's session and then the account, so that a session ending at that
   moment ends what it starts; a reset holds the account first. One of the two is ended, and without this
   the owner saw an error. So does everything else that ends several sign-ins at once: signing out, going on
   to another host, and changing or removing a provider. Nothing but the transaction happens in what runs
   again: emails go, and one-use tokens are spent, outside it.
