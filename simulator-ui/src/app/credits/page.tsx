import fs from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { PageHeader } from "@/app/components/page-header";
import { SITE } from "@/app/site";

export const metadata: Metadata = {
  title: "Open source credits",
  description: "Open source projects ArchAgenticRAG is built on, with their licenses.",
};
export const dynamic = "force-static";

const COMPONENTS = [
  { name: "Next.js", license: "MIT", url: "https://github.com/vercel/next.js" },
  { name: "React", license: "MIT", url: "https://github.com/facebook/react" },
  { name: "Tailwind CSS", license: "MIT", url: "https://github.com/tailwindlabs/tailwindcss" },
  { name: "shadcn/ui", license: "MIT", url: "https://github.com/shadcn-ui/ui" },
  { name: "Radix Primitives", license: "MIT", url: "https://github.com/radix-ui/primitives" },
  { name: "Lucide", license: "ISC, some icons MIT", url: "https://github.com/lucide-icons/lucide" },
  { name: "Three.js", license: "MIT", url: "https://github.com/mrdoob/three.js" },
  { name: "React Three Fiber and Drei", license: "MIT", url: "https://github.com/pmndrs/react-three-fiber" },
  { name: "Chart.js", license: "MIT", url: "https://github.com/chartjs/Chart.js" },
  { name: "Transformers.js", license: "Apache-2.0", url: "https://github.com/huggingface/transformers.js" },
  { name: "LangChain.js", license: "MIT", url: "https://github.com/langchain-ai/langchainjs" },
  { name: "Zustand", license: "MIT", url: "https://github.com/pmndrs/zustand" },
  { name: "Inter", license: "OFL-1.1", url: "https://github.com/rsms/inter" },
  { name: "Space Grotesk", license: "OFL-1.1", url: "https://github.com/floriankarsten/space-grotesk" },
  { name: "JetBrains Mono", license: "OFL-1.1", url: "https://github.com/JetBrains/JetBrainsMono" },
];

export default function CreditsPage() {
  // Read at build time from the license file that must ship with the adapted code.
  const upstreamLicense = fs.readFileSync(path.join(process.cwd(), "LICENSE"), "utf8");

  return (
    <div className="page-shell max-w-4xl space-y-12">
      <PageHeader
        title="Open source credits"
        description={`${SITE.name} is built on the work of others. These projects keep their own copyright and licenses.`}
      />

      <section aria-labelledby="rag-play" className="space-y-4">
        <h2 id="rag-play" className="text-2xl font-semibold">RAG-Play</h2>
        <p className="leading-relaxed text-subtle">
          The Pipeline Lab and the original application shell are adapted from{" "}
          <a
            href="https://github.com/Kain-90/RAG-Play"
            target="_blank"
            rel="noreferrer"
            className="text-info underline underline-offset-4 hover:text-foreground"
          >
            RAG-Play
          </a>
          , used under the MIT License. Its notice is reproduced in full:
        </p>
        <pre
          tabIndex={0}
          className="overflow-x-auto whitespace-pre-wrap rounded-lg border bg-card p-5 text-xs leading-relaxed text-subtle"
        >
          {upstreamLicense}
        </pre>
      </section>

      <section aria-labelledby="components" className="space-y-4">
        <h2 id="components" className="text-2xl font-semibold">Libraries and fonts</h2>
        <ul className="divide-y rounded-lg border">
          {COMPONENTS.map((component) => (
            <li key={component.name} className="flex items-baseline justify-between gap-4 px-4 py-3 text-sm">
              <a
                href={component.url}
                target="_blank"
                rel="noreferrer"
                className="font-medium underline-offset-4 hover:underline"
              >
                {component.name}
              </a>
              <span className="text-right text-subtle">{component.license}</span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">
          Backend components and model licenses are listed in{" "}
          <a
            href={`${SITE.repository}/blob/main/THIRD_PARTY_NOTICES.md`}
            target="_blank"
            rel="noreferrer"
            className="text-info underline underline-offset-4 hover:text-foreground"
          >
            THIRD_PARTY_NOTICES.md
          </a>
          .
        </p>
      </section>
    </div>
  );
}
