import { loader } from "fumadocs-core/source";
import { metaSchema, pageSchema } from "fumadocs-core/source/schema";
import { defineDocs } from "fumadocs-mdx/macro";

const docs = defineDocs({
  dir: "content/docs",
  docs: { schema: pageSchema },
  meta: { schema: metaSchema },
});

// Pages are served from the root of docs.backcasthq.com.
export const source = loader({
  baseUrl: "/",
  source: docs.toFumadocsSource(),
});
