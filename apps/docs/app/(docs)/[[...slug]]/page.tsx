import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Editions } from "@/components/editions";
import { getMDXComponents } from "@/components/mdx";
import { plainToc } from "@/lib/plain-toc";
import { source } from "@/lib/source";

type Props = { params: Promise<{ slug?: string[] }> };

export default async function Page({ params }: Props) {
  const { slug } = await params;
  const page = source.getPage(slug);
  if (!page) notFound();

  const MDX = page.data.body;

  return (
    <DocsPage toc={plainToc(page.data.toc)} full={page.data.full ?? false}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <Editions editions={page.data.editions} />
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        {/* Relative links between .mdx files resolve to their page URLs. */}
        <MDX components={getMDXComponents({ a: createRelativeLink(source, page) })} />
      </DocsBody>
    </DocsPage>
  );
}

export function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = source.getPage(slug);
  if (!page) notFound();

  return { title: page.data.title, description: page.data.description ?? null };
}
