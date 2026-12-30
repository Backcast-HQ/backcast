import { ToastProvider } from "@backcast/ui";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { OperateAsBanner } from "../../components/operate-as-banner.tsx";
import { SignInNews } from "../../components/sign-in-news.tsx";
import { newsCookie, newsMessage } from "../../lib/sign-in-news.ts";
import { currentOperateAs } from "../../lib/operate-as.ts";
import { requireUser } from "../../lib/session.ts";

/**
 * Every page in here is signed-in only. Pages check again themselves (see requireUser), and each
 * section renders its own shell, since the menu depends on the workspace. The toast provider is
 * here, above the shells, so a confirmation outlives a move to another page. In a session as a
 * member (ADR 0030), its banner tops every page, with no way to close it.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  await requireUser();
  const operating = await currentOperateAs();
  const news = newsCookie();
  const said = newsMessage((await cookies()).get(news.name)?.value);
  return (
    <ToastProvider>
      {operating ? <OperateAsBanner session={operating} /> : null}
      {said && !operating ? <SignInNews message={said} cookie={news} /> : null}
      {children}
    </ToastProvider>
  );
}
