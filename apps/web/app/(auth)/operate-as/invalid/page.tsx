import type { Metadata } from "next";
import { Spent } from "../spent.tsx";

export const metadata: Metadata = { title: "Link not valid", robots: { index: false } };

/** Where a session's link that wouldn't open lands (ADR 0030), whatever the reason. */
export default function OperateAsInvalidPage() {
  return <Spent />;
}
