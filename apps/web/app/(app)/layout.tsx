import type { ReactNode } from "react";
import { requireUser } from "../../lib/session.ts";

/**
 * Every page in here is signed-in only. Pages check again themselves (see requireUser), and each
 * section renders its own shell, since the menu depends on the workspace.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  await requireUser();
  return children;
}
