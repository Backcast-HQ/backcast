import { DEMO_CLIENT_ID, DEMO_WORKSPACE_ID, inDemo } from "./fixtures.ts";

// Engagements and efforts that exist only for the goals specs to change, one set per Playwright
// project so the phone and desktop runs never race. The efforts are made by hand (no campaigns, so
// they count nothing) and rest archived, so the default views and their screenshots never show them.

export type Project = "phone" | "desktop";

const ids = {
  phone: {
    engagement: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0201",
    efforts: ["8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0211", "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0212"],
  },
  desktop: {
    engagement: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0202",
    efforts: ["8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0221", "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0222"],
  },
} as const;

export function fixtureGoals(project: string) {
  const p: Project = project === "phone" ? "phone" : "desktop";
  return {
    engagement: { id: ids[p].engagement, name: `Fixture launch (${p})` },
    efforts: ids[p].efforts.map((id, i) => ({ id, name: `Fixture effort ${"AB"[i]} (${p})` })),
  };
}

/**
 * Puts one project's fixtures back as they started. Only its own: the other project may be running.
 * Safe to run again.
 */
export async function resetFixtureGoals(project: string): Promise<void> {
  await inDemo(async (c) => {
    {
      const f = fixtureGoals(project);
      await c.query(
        `insert into engagements (workspace_id, id, client_id, name, starts_on, ends_on)
         values ($1, $2, $3, $4, '2026-11-01', '2026-11-30')
         on conflict (workspace_id, id) do update
           set name = excluded.name, starts_on = excluded.starts_on, ends_on = excluded.ends_on,
               status = 'active'`,
        [DEMO_WORKSPACE_ID, f.engagement.id, DEMO_CLIENT_ID, f.engagement.name],
      );
      for (const e of f.efforts) {
        await c.query(
          `insert into efforts
             (workspace_id, id, client_id, name, name_edited, channel, origin, status,
              starts_on, ends_on)
           values ($1, $2, $3, $4, true, 'other', 'manual', 'archived', '2026-11-02', '2026-11-20')
           on conflict (workspace_id, id) do update
             set name = excluded.name, status = 'archived', engagement_id = null,
                 starts_on = excluded.starts_on, ends_on = excluded.ends_on`,
          [DEMO_WORKSPACE_ID, e.id, DEMO_CLIENT_ID, e.name],
        );
      }
    }
  });
}
