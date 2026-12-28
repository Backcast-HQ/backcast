import { connectionAlertsOn } from "@backcast/db";
import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { getsConnectionAlerts } from "../../../../../../lib/connections.ts";
import { canSendEmail } from "../../../../../../lib/email.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { setAlerts } from "./actions.ts";
import { SwitchForm } from "../../../../../../components/action-forms.tsx";

export const metadata: Metadata = { title: "Notifications" };

/**
 * The signed-in person's own notifications in this workspace. Owners and admins get an email when
 * a connection goes down and when it recovers, and can turn that off for themselves here.
 */
export default async function NotificationsPage({
  params,
}: PageProps<"/w/[slug]/settings/notifications">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const { on, role } = await inWorkspace(ctx, async (tx, role) => ({
    on: (await connectionAlertsOn(tx, ctx.user.id)) ?? false,
    role,
  }));
  const eligible = getsConnectionAlerts(role);
  const email = canSendEmail();

  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="Notifications" />
      <Card className="flex max-w-xl flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">Connection alerts</h2>
          <p className="text-sm text-text-2">
            When a connection stops syncing (it keeps failing, or a login needs someone to sign in
            again), Backcast emails the workspace&apos;s owners and admins once, and again when it
            recovers. The brand&apos;s pages show a banner while it&apos;s down.
          </p>
        </div>
        {eligible ? (
          <div className="flex items-start justify-between gap-4 border-t border-sunken pt-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span id="alerts-label" className="text-sm font-medium">
                Email me about connections
              </span>
              <span id="alerts-help" className="text-xs text-muted">
                Sent to {ctx.user.email}. Only this workspace; your other workspaces keep their own
                setting.
              </span>
            </div>
            <SwitchForm
              action={setAlerts}
              fields={{ slug: ctx.workspace.slug }}
              on={on}
              labelledBy="alerts-label"
              describedBy="alerts-help"
            />
          </div>
        ) : (
          <p className="border-t border-sunken pt-3 text-sm text-text-2">
            These go to owners and admins, who can fix a connection. You see the banner on the
            brand&apos;s pages.
          </p>
        )}
        {email ? null : (
          <p className="text-xs text-muted">
            This install can&apos;t send email yet, so alerts go to the server log instead. Whoever
            runs Backcast sets BACKCAST_SMTP_URL to turn email on.
          </p>
        )}
      </Card>
    </>
  );
}
