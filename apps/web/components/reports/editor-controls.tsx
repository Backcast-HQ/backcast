"use client";

// Small controls the module editor and its settings share.

/** A checkbox with its label, a 40px row to tap. */
export function Check({
  id,
  label,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean | undefined;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-10 items-center gap-2.5">
      <input
        type="checkbox"
        id={id}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 shrink-0 accent-action"
      />
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
    </div>
  );
}
