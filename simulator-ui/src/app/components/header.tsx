import Logo from "@/components/logo.svg";
import Image from "next/image";
import Link from "next/link";
import { Github } from "lucide-react";

export function Header() {
  const githubUrl = "https://github.com/Kain-90/RAG-Play";
  return (
    <nav className="fixed top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="container max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex h-16 items-center justify-between">
        <div className="flex items-center gap-6">
          <Link className="flex items-center space-x-3" href="/">
            <div className="h-8 w-8">
              <Image src={Logo} alt="Logo" className="h-full w-full" />
            </div>
            <span className="font-semibold text-xl">ArchAgenticRAG</span>
          </Link>
          <div className="hidden sm:flex items-center gap-4 text-sm font-medium">
            <Link href="/playground" className="text-foreground/80 hover:text-foreground transition-colors">
              Five RAG Playground
            </Link>
            <Link href="/experiment" className="text-foreground/60 hover:text-foreground transition-colors">
              Pipeline Lab
            </Link>
          </div>
        </div>
        
        <Link
          href={githubUrl}
          target="_blank"
          rel="noopener nofollow"
          className="flex items-center space-x-2 text-foreground/60 hover:text-foreground transition-colors"
          aria-label="View on GitHub"
        >
          <Github className="h-6 w-6" />
        </Link>
      </div>
    </nav>
  );
}
