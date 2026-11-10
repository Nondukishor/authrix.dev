import { CodeBlock } from "@identity/ui/components/code-block";
import { PageHeader } from "@identity/ui/components/page-header";
import { Alert, Box, Typography } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { allDocs, findDoc, type DocBlock } from "@/lib/docs";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return allDocs.map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = findDoc((await params).slug);
  return page ? { title: page.title, description: page.description } : {};
}

function Block({ block }: { block: DocBlock }) {
  switch (block.kind) {
    case "h":
      return <Typography component="h2" variant="h3" sx={{ mt: 4, mb: 1 }}>{block.text}</Typography>;
    case "p":
      return <Typography sx={{ my: 1.5 }}>{block.text}</Typography>;
    case "list":
      return (
        <Box component="ul" sx={{ pl: 3, my: 1.5, "& li": { my: 0.75 } }}>
          {block.items.map((item) => <Typography component="li" key={item}>{item}</Typography>)}
        </Box>
      );
    case "code":
      return <CodeBlock code={block.code} language={block.language} title={block.title} />;
    case "note":
      return <Alert severity="info" sx={{ my: 2 }}>{block.text}</Alert>;
  }
}

export default async function DocPage({ params }: Props) {
  const page = findDoc((await params).slug);
  if (!page) notFound();
  return (
    <article>
      <PageHeader eyebrow="Documentation" title={page.title} description={page.description} />
      {page.blocks.map((block, index) => <Block key={index} block={block} />)}
    </article>
  );
}
