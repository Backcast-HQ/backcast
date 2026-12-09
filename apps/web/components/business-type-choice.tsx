import {
  BUSINESS_TYPE_COPY,
  BUSINESS_TYPE_OPTIONS,
  isBusinessType,
} from "../lib/business-types.ts";

/**
 * "What kind of business is it?": an online store, lead generation, or both. It sets which tiles
 * the brand's Overview starts from. An online store until someone picks another.
 */
export function BusinessTypeChoice({
  value,
  invalid,
}: {
  value?: string | undefined;
  invalid?: boolean | undefined;
}) {
  const current = value && isBusinessType(value) ? value : "online_store";
  return (
    <fieldset
      className="flex flex-col gap-1"
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? "form-error" : undefined}
    >
      <legend className="mb-1.5 text-[13px] font-medium">What kind of business is it?</legend>
      {BUSINESS_TYPE_OPTIONS.map((type) => (
        <label key={type} className="flex min-h-10 items-start gap-2.5 py-1 text-sm">
          <input
            type="radio"
            name="businessType"
            value={type}
            defaultChecked={type === current}
            className="mt-0.5 size-5 shrink-0 accent-(--action)"
          />
          <span>
            <span className="font-medium">{BUSINESS_TYPE_COPY[type].label}</span>
            <span className="block text-xs text-muted">{BUSINESS_TYPE_COPY[type].help}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
