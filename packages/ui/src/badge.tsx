import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn.ts";
import { Icon, type IconName } from "./icons.tsx";

export type BadgeTone = "success" | "warning" | "danger" | "hit" | "info" | "neutral";

const TONES: Record<BadgeTone, { className: string; icon?: IconName }> = {
  success: { className: "bg-success-bg text-success", icon: "check" },
  warning: { className: "bg-warning-bg text-warning", icon: "alert" },
  danger: { className: "bg-danger-bg text-danger", icon: "down" },
  hit: { className: "bg-hit-bg text-hit", icon: "target" },
  info: { className: "border border-info-border bg-info-bg text-info-text" },
  neutral: { className: "border border-border text-muted font-medium" },
};

/**
 * A pill. Status tones (success, warning, danger, hit) always show an icon with the word, never
 * color alone (kit rule), so the label is required. Neutral is for plain tags such as "Draft";
 * info, spruce-tinted, for a tag that should catch the eye without being a status, such as "New".
 */
export function Badge({
  tone = "neutral",
  className,
  children,
  ...props
}: Omit<ComponentProps<"span">, "children"> & { tone?: BadgeTone; children: ReactNode }) {
  const { className: toneClass, icon } = TONES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-semibold",
        toneClass,
        className,
      )}
      {...props}
    >
      {icon ? <Icon name={icon} size={12} strokeWidth={2.5} /> : null}
      {children}
    </span>
  );
}
