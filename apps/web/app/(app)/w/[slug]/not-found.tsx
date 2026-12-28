import { Message } from "../../../../components/message-page.tsx";
import { NotFoundTitle } from "../../../../components/not-found-title.tsx";
import { WorkspaceHomeLink } from "../../../../components/workspace-home-link.tsx";

/**
 * An address in a workspace the person is in that isn't a page, beside the workspace's menu. A
 * brand or report that's gone, was never there or is in another workspace all read the same.
 */
export default function WorkspacePageNotFound() {
  return (
    <Message title="Page not found" actions={<WorkspaceHomeLink />}>
      There&apos;s nothing at this address, or it isn&apos;t something you can open.
      <NotFoundTitle />
    </Message>
  );
}
