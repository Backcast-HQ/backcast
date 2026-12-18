import { AssistantLauncher } from "../../../../../../components/assistant-launcher.tsx";
import { BrandTheme } from "../../../../../../components/brand-theme.tsx";
import { canManageAi } from "../../../../../../lib/ai-forms.ts";
import { loadAssistantLauncher } from "../../../../../../lib/assistant/panel.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";
import { requireWorkspace } from "../../../../../../lib/workspace.ts";
import { deleteConversationAction } from "./assistant/actions.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every page of a brand wears its theme (ADR 0029), the menu included, while it's open; the
 * workspace's own pages stay Contour. The style element leaves with the brand's pages.
 *
 * Every brand page carries the assistant too (ADR 0024, amended): a launcher at the foot of the
 * screen that opens the chat over the page. The layout stays mounted as the person moves between
 * the brand's pages, so an open chat, and an answer on its way, go with them. A brand that isn't
 * in the workspace gets neither; its page says it's not found.
 */
export default async function BrandLayout({
  children,
  params,
}: LayoutProps<"/w/[slug]/b/[brandId]">) {
  const { slug, brandId } = await params;
  const launcher = UUID.test(brandId)
    ? await loadAssistantLauncher(await requireWorkspace(slug), brandId)
    : null;
  return (
    <>
      <BrandTheme accent={launcher?.brand.accentColor ?? null} />
      {children}
      {/* Room at the foot of the page, so the launcher never covers its last line. */}
      {launcher ? <div aria-hidden className="h-16 print:hidden" /> : null}
      {launcher ? (
        <AssistantLauncher
          slug={slug}
          brandId={launcher.brand.id}
          brandName={launcher.brand.name}
          model={launcher.model}
          setUpHref={canManageAi(launcher.role) ? workspacePath(slug, "/settings/ai") : null}
          fieldsHref={workspacePath(slug, `/b/${launcher.brand.id}/fields`)}
          deleteAction={deleteConversationAction}
        />
      ) : null}
    </>
  );
}
