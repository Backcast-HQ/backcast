import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "Page not found" };

/**
 * Any other address under a workspace. Without a page here Next would answer with the app's own
 * not-found page, outside the workspace's layout; this keeps its menu (and its check that the
 * person is in it).
 */
export default function UnknownWorkspacePage() {
  notFound();
}
