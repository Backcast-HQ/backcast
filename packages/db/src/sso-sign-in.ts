// Finishing a sign-in through a workspace's identity provider (ADR 0064): in the browser that asked, so
// it's known who is signed in there already. This is where it's settled whose account the address is,
// whether they join the workspace, and on what terms. The provider vouches for the address, and that
// alone never opens an account someone else may have made, or access someone else took away.
import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { auditTx, recordAudit, type AuditClient, type AuditContext } from "./audit.ts";
import { joinByInvitation } from "./join-by-invitation.ts";
import { hashToken, isToken, newToken } from "./one-time-tokens.ts";
import { accounts, sessions } from "./schema/auth.ts";
import { invitations } from "./schema/invitations.ts";
import { membershipDepartures, ssoDomains, ssoProviders } from "./schema/sso.ts";
import { memberships, users, workspaces } from "./schema/tenancy.ts";
import { sessionHandoffs, workspaceSessions } from "./schema/workspace-sessions.ts";
import { emailDomain } from "./sso-providers.ts";
import { lockInvitee, retryDeadlock } from "./team.ts";
import { postgresError, type ScopedTx } from "./tenant.ts";
import { logSignIn, startWorkspaceSession } from "./workspace-sessions.ts";

/**
 * How long after a provider's answer anything made from it can still be used: the time to say whether
 * to sign in as someone else, however often it's asked. Whoever the provider has cut off since can't
 * keep an old answer alive.
 */
export const SSO_ANSWER_SECONDS = 600;

/** Who the browser is signed in as already, on the shared host. */
export interface SignedInThere {
  userId: string;
  /** By a sign-in of their own: a password, Google or Microsoft. Not a provider's, or staff's. */
  full: boolean;
  /** That sign-in's id: in `sessions`, or for a provider's in `workspace_sessions`. */
  sessionId: string;
}

/**
 * Why a provider's word isn't enough:
 * - `account`: an account uses the address that someone can sign in to another way. Whoever made it may
 *   not be the person the provider means now, so they have to show it's theirs.
 * - `invitation`: they left the workspace or were removed, or their latest invitation to it ran out or
 *   was withdrawn.
 * - `sign_in`: anything else: the provider's gone, or the install lets in nobody new.
 */
export type SsoRefusal = "account" | "invitation" | "sign_in";

export type SsoFinish =
  /** Not a provider's answer: it may be another handoff's token. */
  | { kind: "none" }
  /** Spent, late, from another browser or on another host. */
  | { kind: "failed" }
  /** It would sign out who's signed in there. `token` stands for this one if they agree to it. */
  | { kind: "switch"; token: string }
  | {
      kind: "refused";
      why: SsoRefusal;
      provider: { id: string; workspaceId: string };
      workspaceSlug: string | null;
      returnPath: string;
    }
  | { kind: "in"; token: string; returnPath: string; userId: string };

export interface SsoSignIns {
  /**
   * Spends a provider's answer, right or wrong, and starts the session it's for. Someone there
   * already keeps their role and brands. Anyone else joins: by the latest invitation to their address,
   * on its terms, and with the provider's default role only if they were never invited. With `there` signed
   * in as someone else, nothing happens until it's presented again with `switching`.
   * `newAccount` and `log` are asked before anything is held.
   */
  finish(
    token: string,
    state: string,
    options: {
      host: string;
      there: SignedInThere | null;
      switching: boolean;
      newAccount: (email: string) => Promise<boolean>;
      log: (workspaceId: string) => Promise<boolean>;
      client: AuditClient;
    },
  ): Promise<SsoFinish>;
  /** Whom an unspent answer would sign in, and to what, for the browser that holds its state. */
  waiting(
    tokenHash: string,
    state: string,
  ): Promise<{ email: string; workspaceName: string } | null>;
}

/**
 * Whether the sign-in the browser brought is there yet. A full one, which shows whose the account is, is
 * kept there for the transaction.
 */
async function stillSignedIn(tx: ScopedTx, there: SignedInThere): Promise<boolean> {
  const s = sessions;
  const mine = and(eq(s.id, there.sessionId), eq(s.userId, there.userId));
  const own = await tx
    .select({ id: s.id })
    .from(s)
    .where(and(mine, sql`${s.expiresAt} > now()`))
    .for("key share");
  if (own.length > 0 || there.full) return own.length > 0;
  const w = workspaceSessions;
  const held = await tx
    .select({ id: w.id })
    .from(w)
    .where(and(eq(w.id, there.sessionId), eq(w.userId, there.userId), sql`${w.expiresAt} > now()`));
  return held.length > 0;
}

export function ssoSignIns(db: NodePgDatabase): SsoSignIns {
  const h = sessionHandoffs;
  return {
    async finish(token, state, { host, there, switching, newAccount, log, client }) {
      if (!isToken(token)) return { kind: "none" };
      // Spent first, and for good, in a statement of its own, as every handoff is.
      const [spent] = await db
        .delete(h)
        .where(and(eq(h.tokenHash, hashToken(token)), isNotNull(h.ssoEmail)))
        .returning({
          stateHash: h.stateHash,
          workspaceId: h.workspaceId,
          providerId: h.providerId,
          email: h.ssoEmail,
          host: h.host,
          returnPath: h.returnPath,
          answeredAt: h.ssoAnsweredAt,
          live: sql<boolean>`${h.expiresAt} > now()`,
        });
      if (!spent) return { kind: "none" };
      const { workspaceId, providerId, email, stateHash, returnPath, answeredAt } = spent;
      const domain = email && emailDomain(email);
      if (!spent.live || !isToken(state) || hashToken(state) !== stateHash) {
        return { kind: "failed" };
      }
      if (spent.host !== host || !email || !domain || !providerId) return { kind: "failed" };
      const provider = { id: providerId, workspaceId };
      const refuse = (why: SsoRefusal, workspaceSlug: string | null = null) =>
        ({ kind: "refused", why, provider, workspaceSlug, returnPath }) as const;

      const known = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
      if (known.length === 0 && !(await newAccount(email))) return refuse("sign_in");
      const logs = await log(workspaceId);

      const settle = () =>
        db.transaction(async (tx) => {
          // The workspace, the membership, the address, then an invitation (team.ts). The workspace is held as
          // accepting an invitation holds it, so a purge can't start between here and the join.
          const [workspace] = await tx
            .select({ slug: workspaces.slug })
            .from(workspaces)
            .where(and(eq(workspaces.id, workspaceId), sql`${workspaces.deleteAfter} is null`))
            .for("no key update");
          if (!workspace) return refuse("sign_in");
          const { slug } = workspace;
          const p = ssoProviders;
          const [allowed] = await tx
            .select({ role: p.defaultRole })
            .from(p)
            .innerJoin(
              ssoDomains,
              and(eq(ssoDomains.providerId, p.id), eq(ssoDomains.domain, domain)),
            )
            .where(and(eq(p.id, providerId), eq(p.workspaceId, workspaceId)))
            .for("key share", { of: p });
          if (!allowed) return refuse("sign_in", slug);
          const [person] = await tx
            .select({
              id: users.id,
              name: users.name,
              confirmed: users.emailVerified,
              madeByProvider: users.madeByProvider,
            })
            .from(users)
            .where(eq(users.email, email));
          // Deleted since it was looked up, when nobody was asked whether to make another.
          if (known.length > 0 && person?.id !== known[0]?.id) return refuse("sign_in", slug);
          // Ended since the request began, by a new password say: it says nothing any more. Held until
          // this is done, so one ending now ends what this starts too.
          if (there && !(await stillSignedIn(tx, there))) return refuse("sign_in", slug);
          // Someone being removed is waited for, and then isn't here.
          const [member] = person
            ? await tx
                .select({ userId: memberships.userId })
                .from(memberships)
                .where(
                  and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, person.id)),
                )
                .for("key share")
            : [];
          // This browser has shown the account is theirs, and the provider that the address is.
          const proven = person !== undefined && there?.full === true && there.userId === person.id;
          let invitation: typeof invitations.$inferSelect | undefined;
          if (!member) {
            // Anyone inviting this address now is finished first, and these see what they did.
            await lockInvitee(tx, workspaceId, email);
            const inv = invitations;
            const open = sql`(${inv.acceptedAt} is null and ${inv.revokedAt} is null)`;
            [invitation] = await tx
              .select()
              .from(inv)
              .where(and(eq(inv.workspaceId, workspaceId), eq(inv.email, email)))
              // The open one is the latest: making another withdraws it. Then by when, as each app
              // server's clock had it.
              .orderBy(sql`${open} desc`, desc(inv.createdAt))
              .limit(1)
              .for("update");
            // The workspace's last word on what they may open. Run out, or withdrawn for any reason,
            // whoever sent it having left among them, it's a no and not a way to more; accepted, they
            // were here and have gone.
            if (
              invitation &&
              (invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= new Date())
            ) {
              return refuse("invitation", slug);
            }
            const d = membershipDepartures;
            const [left] = invitation
              ? []
              : await tx
                  .select({ email: d.email })
                  .from(d)
                  .where(and(eq(d.workspaceId, workspaceId), eq(d.email, email)));
            if (left) return refuse("invitation", slug);
            // After those, which signing in to an account wouldn't change. Confirmed or not: an
            // address can pass from one person to the next, and the last one's password with it.
            if (person && !proven) {
              const [wayIn] = await tx
                .select({ id: accounts.id })
                .from(accounts)
                .where(eq(accounts.userId, person.id))
                .limit(1);
              // Made by a provider, with nothing added since: only providers can sign in to it.
              if (!person.madeByProvider || wayIn) return refuse("account", slug);
            }
          }
          if (there && there.userId !== person?.id && !switching)
            return { kind: "switch" } as const;

          let userId = person?.id;
          if (!userId) {
            // No password and no confirmed address: only providers sign them in.
            userId = randomUUID();
            const made = await tx
              .insert(users)
              .values({ id: userId, email, madeByProvider: true })
              .onConflictDoNothing()
              .returning({ id: users.id });
            // Someone made one this moment: whose it is hasn't been settled.
            if (made.length === 0) return refuse("sign_in", slug);
          }
          if (!member) {
            if (person && !person.confirmed && proven) {
              await tx
                .update(users)
                .set({ emailVerified: true, updatedAt: sql`now()` })
                .where(eq(users.id, userId));
            }
            const name = person?.name ?? null;
            const audit: AuditContext | null = logs
              ? { workspaceId, actor: { kind: "user", userId, name, email } }
              : null;
            if (invitation) await joinByInvitation(tx, invitation, userId, new Date(), audit);
            else {
              await tx.insert(memberships).values({ workspaceId, userId, role: allowed.role });
              if (audit) {
                auditTx(tx, audit);
                await recordAudit(tx, "member.joined", {
                  type: "member",
                  id: userId,
                  label: email,
                });
              }
            }
          }
          const session = await startWorkspaceSession(tx, {
            host,
            workspaceId,
            userId,
            providerId,
          });
          if (!session) throw new Error("the provider's session wasn't started");
          if (logs) await logSignIn(tx, "auth.sso_signed_in", workspaceId, userId, client);
          return { kind: "in", token: session, returnPath, userId } as const;
        });
      const settled = await retryDeadlock(settle);
      if (settled.kind !== "switch") return settled;
      const next = newToken();
      try {
        await db.insert(h).values({
          tokenHash: hashToken(next),
          stateHash,
          workspaceId,
          ssoEmail: email,
          host,
          providerId,
          returnPath,
          ssoAnsweredAt: answeredAt,
          expiresAt: sql`${answeredAt?.toISOString()}::timestamptz + make_interval(secs => ${SSO_ANSWER_SECONDS})`,
        });
      } catch (error) {
        // Those ran out this moment.
        if (postgresError(error)?.code === "23514") return { kind: "failed" };
        // The provider was removed meanwhile.
        if (postgresError(error)?.code === "23503") return refuse("sign_in");
        throw error;
      }
      return { kind: "switch", token: next };
    },
    async waiting(tokenHash, state) {
      if (!/^[0-9a-f]{64}$/.test(tokenHash) || !isToken(state)) return null;
      const [row] = await db
        .select({ email: h.ssoEmail, workspaceName: workspaces.name })
        .from(h)
        .innerJoin(workspaces, eq(workspaces.id, h.workspaceId))
        .where(
          and(
            eq(h.tokenHash, tokenHash),
            eq(h.stateHash, hashToken(state)),
            sql`${h.expiresAt} > now()`,
          ),
        );
      return row?.email ? { email: row.email, workspaceName: row.workspaceName } : null;
    },
  };
}
