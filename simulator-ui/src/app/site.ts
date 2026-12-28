/** Product identity and navigation, shared by the header, footer, metadata and home page. */
export const SITE = {
  name: "ArchAgenticRAG",
  tagline: "Explore. Understand. Architect.",
  description:
    "Run, inspect and compare five retrieval-augmented generation architectures, step through the retrieval pipeline, and watch bounded agents coordinate.",
  url: "https://archagenticrag.vercel.app",
  repository: "https://github.com/anjinapp-aryan/ArchAgenticRAG",
  author: "Anjinappa",
} as const;

export const NAV_ITEMS = [
  { href: "/playground", label: "Playground" },
  { href: "/experiment", label: "Pipeline Lab" },
  { href: "/multi-agent", label: "Multi-Agent Lab" },
  { href: "/evaluation", label: "Evaluation" },
  { href: "/learn", label: "Learn" },
] as const;
