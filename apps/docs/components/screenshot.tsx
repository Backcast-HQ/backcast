import { screenshotPictures } from "@/components/screenshot-sources";

/**
 * A screen of Backcast, as CI takes it from the demo workspace: `<Screenshot name="overview"
 * alt="…" />`. Both themes are in the page and CSS shows the one matching the reader's (the `dark`
 * class the theme toggle sets on <html>, see global.css); each is a <picture> that picks the phone
 * shot on a narrow screen. The pictures are lazy, so the one not shown is never downloaded.
 */
export function Screenshot({ name, alt }: { name: string; alt: string }) {
  return (
    <figure className="tp-shot">
      {screenshotPictures(name).map(({ theme, className, phone, desktop }) => (
        <picture key={theme} className={className}>
          <source {...phone} />
          <img {...desktop} alt={alt} loading="lazy" decoding="async" />
        </picture>
      ))}
    </figure>
  );
}
