"use client";

import { ErrorMessage } from "../../../../components/error-message.tsx";
import { WorkspaceHomeLink } from "../../../../components/workspace-home-link.tsx";

/** A workspace page that failed, beside the workspace's menu. */
export default function WorkspaceError({ retry }: { retry: () => void }) {
  return <ErrorMessage retry={retry} back={<WorkspaceHomeLink />} />;
}
