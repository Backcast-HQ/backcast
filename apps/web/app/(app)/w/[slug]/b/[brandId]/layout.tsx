import type { Metadata } from "next";
import { AssistantLauncher } from "../../../../../../components/assistant-launcher.tsx";
import { BrandTheme } from "../../../../../../components/brand-theme.tsx";
import { canManageAi } from "../../../../../../lib/ai-forms.ts";
import { isClient } from "../../../../../../lib/clients.ts";
import { frameTitle } from "../../../../../../lib/frame-title.ts";
import { launcherFor } from "../../../../../../lib/assistant/panel.ts";
import { namedTitle } from "../../../../../../lib/page-title.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";
import { deleteConversationAction } from "./assistant/actions.ts";

/** A brand's pages name it in the tab, "Overview · Acme · Backcast", so two brands' tabs differ. */
export async function generateMetadata({
  params,
}: LayoutProps<"/w/[slug]/b/[brandId]">): Promise<Metadata> {
  const { slug, brandId } = await params;
  // Not theirs, or not there: the page says it's not found.
  const launcher = await launcherFor(slug, brandId).catch(() => null);
  if (!launcher) return {};
  return { title: namedTitle(launcher.brand.name, (await frameTitle(slug)) ?? undefined) };
}

/**
 * Every page of a brand wears its theme (ADR 0029), the menu included, while it's open; the
 * workspace's own pages stay Contour. The style element leaves with the brand's pages.
 *
 * Every brand page carries the assistant too (ADR 0024, amended): a launcher at the foot of the
 * screen that opens the chat over the page. The layout stays mounted as the person moves between
 * the brand's pages, so an open chat, and an answer on its way, go with them. A brand that isn't
 * in the workspace gets neither; its page says it's not found. A client (ADR 0060) gets the theme
 * alone.
 */
export default async function BrandLayout({
  children,
  params,
}: LayoutProps<"/w/[slug]/b/[brandId]">) {
  const { slug, brandId } = await params;
  const launcher = await launcherFor(slug, brandId);
  const assistant = launcher && !isClient(launcher.role) ? launcher : null;
  return (
    <>
      <BrandTheme accent={launcher?.brand.accentColor ?? null} />
      {children}
      {/* Room at the foot of the page, so the launcher never covers its last line. */}
      {assistant ? <div aria-hidden className="h-16 print:hidden" /> : null}
      {assistant ? (
        <AssistantLauncher
          slug={slug}
          brandId={assistant.brand.id}
          brandName={assistant.brand.name}
          model={assistant.model}
          setUpHref={canManageAi(assistant.role) ? workspacePath(slug, "/settings/ai") : null}
          fieldsHref={workspacePath(slug, `/b/${assistant.brand.id}/fields`)}
          deleteAction={deleteConversationAction}
        />
      ) : null}
    </>
  );
}
