import { ClientTabs } from "../../../../../../components/client-tabs.tsx";

/** Every page of one client opens with its tabs. Each page checks the client itself. */
export default async function ClientLayout({
  children,
  params,
}: LayoutProps<"/w/[slug]/c/[clientId]">) {
  const { slug, clientId } = await params;
  return (
    <>
      <ClientTabs base={`/w/${encodeURIComponent(slug)}/c/${encodeURIComponent(clientId)}`} />
      {children}
    </>
  );
}
