import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import { Mark } from "@/components/mark";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="tp-lockup">
          <Mark />
          <span className="tp-wordmark">Backcast</span>
          <span className="tp-descriptor">Docs</span>
        </span>
      ),
      url: "/",
    },
    links: [{ text: "backcasthq.com", url: "https://backcasthq.com", external: true }],
  };
}
