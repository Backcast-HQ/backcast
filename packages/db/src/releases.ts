// What the daily update check found (migration 0058, issue #192), as the system role reaches it:
// one row for the whole install. The worker writes it; the web app reads it to tell owners and
// admins about a new release.
import type { ReleaseCheck } from "@backcast/core/updates";
import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { releaseCheck } from "./schema/release-check.ts";
import { memberships, users } from "./schema/tenancy.ts";

/** The last check, with when it ran and which security release was emailed. */
export interface StoredReleaseCheck extends ReleaseCheck {
  checkedAt: Date;
  securityEmailedVersion: string | null;
}

/** The release_check row (SystemDatabase.releases). */
export interface ReleaseStore {
  /** The last check, or null before the first. */
  latest(): Promise<StoredReleaseCheck | null>;
  /** Keeps what a check found, in place of the last. Which security email went is kept. */
  save(check: ReleaseCheck, now: Date): Promise<void>;
  /**
   * Records that the email about a security release is going out. True once per version: send
   * then. False when it was already claimed, or no check has run.
   */
  claimSecurityEmail(version: string): Promise<boolean>;
  /**
   * Gives a claim back when nothing went out, so the next check tries again: the emailed version
   * goes back to `previous`, unless another claim has replaced it since.
   */
  releaseSecurityEmail(version: string, previous: string | null): Promise<void>;
  /** Every workspace owner's address, each once, however many workspaces they own. */
  ownerEmails(): Promise<string[]>;
}

export function releaseStore(db: NodePgDatabase): ReleaseStore {
  return {
    async latest() {
      const [row] = await db
        .select({
          checkedAt: releaseCheck.checkedAt,
          latestVersion: releaseCheck.latestVersion,
          securityVersion: releaseCheck.securityVersion,
          securityEmailedVersion: releaseCheck.securityEmailedVersion,
        })
        .from(releaseCheck)
        .where(eq(releaseCheck.id, 1));
      return row ?? null;
    },
    async save(check, now) {
      const values = {
        checkedAt: now,
        latestVersion: check.latestVersion,
        securityVersion: check.securityVersion,
      };
      await db
        .insert(releaseCheck)
        .values({ id: 1, ...values })
        .onConflictDoUpdate({ target: releaseCheck.id, set: values });
    },
    async claimSecurityEmail(version) {
      const rows = await db
        .update(releaseCheck)
        .set({ securityEmailedVersion: version })
        .where(
          and(
            eq(releaseCheck.id, 1),
            sql`${releaseCheck.securityEmailedVersion} is distinct from ${version}`,
          ),
        )
        .returning({ id: releaseCheck.id });
      return rows.length > 0;
    },
    async releaseSecurityEmail(version, previous) {
      await db
        .update(releaseCheck)
        .set({ securityEmailedVersion: previous })
        .where(and(eq(releaseCheck.id, 1), eq(releaseCheck.securityEmailedVersion, version)));
    },
    async ownerEmails() {
      const rows = await db
        .selectDistinct({ email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.role, "owner"))
        .orderBy(users.email);
      return rows.map((r) => r.email);
    },
  };
}
