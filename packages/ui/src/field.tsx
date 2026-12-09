import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";

/** A text input (kit: Inputs): 40 px, strong border, spruce focus ring, red border when invalid. */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text",
        "focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none",
        "aria-invalid:border-danger",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A labelled field: label above, then the control, then help or an error. Pass the control's id;
 * the error is announced through `aria-describedby` on the control.
 */
export function Field({
  id,
  label,
  help,
  error,
  children,
}: {
  id: string;
  label: string;
  help?: ReactNode;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <span id={`${id}-error`} className="flex items-center gap-1 text-xs text-danger">
          <Icon name="alert" size={14} strokeWidth={2} />
          {error}
        </span>
      ) : help ? (
        <span id={`${id}-help`} className="text-xs text-muted">
          {help}
        </span>
      ) : null}
    </div>
  );
}

export type AlertTone = "warning" | "info" | "danger";

const ALERT_TONES: Record<AlertTone, { box: string; icon: string }> = {
  warning: { box: "border-warning-border bg-warning-bg text-warning-text", icon: "text-warning" },
  info: { box: "border-info-border bg-info-bg text-info-text", icon: "text-info" },
  danger: { box: "border-danger bg-danger-bg text-danger", icon: "" },
};

/**
 * A banner (kit: the stale-sync notice). Icon and words, never color alone. `info` is a notice
 * on a spruce-tinted surface with a spruce icon, for something to know that isn't a problem.
 */
export function Alert({
  tone,
  className,
  children,
  ...props
}: ComponentProps<"div"> & { tone: AlertTone }) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-[10px] border px-3.5 py-3 text-sm",
        ALERT_TONES[tone].box,
        className,
      )}
      {...props}
    >
      <Icon
        name={tone === "info" ? "info" : "alert"}
        strokeWidth={1.75}
        className={cn("mt-px shrink-0", ALERT_TONES[tone].icon)}
      />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
