import { loader } from "fumadocs-core/source";
import { metaSchema, pageSchema } from "fumadocs-core/source/schema";
import { defineDocs } from "fumadocs-mdx/macro";
import { z } from "zod";
import { mergeOverlay } from "./overlay";

// `editions` marks a page that applies only to some editions, such as ["cloud"]; the page shows
// a badge for each. Core pages leave it out.
const schema = pageSchema.extend({ editions: z.array(z.string().min(1)).optional() });

const docs = defineDocs({
  dir: "content/docs",
  docs: { schema },
  meta: { schema: metaSchema },
});

// A host that builds this site with its own pages copies them into content/overlay, which core
// leaves empty. See develop/docs-overlay.mdx.
const overlay = defineDocs({
  dir: "content/overlay",
  docs: { schema },
  meta: { schema: metaSchema },
});

// Pages are served from the root of docs.backcasthq.com.
export const source = loader({
  baseUrl: "/",
  source: {
    files: mergeOverlay(docs.toFumadocsSource().files, overlay.toFumadocsSource().files),
  },
});
