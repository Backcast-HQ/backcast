import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="tp-lockup">
          <span className="tp-wordmark">Backcast</span>
          <span className="tp-descriptor">Docs</span>
        </span>
      ),
      url: "/",
    },
    links: [{ text: "backcasthq.com", url: "https://backcasthq.com", external: true }],
  };
}
