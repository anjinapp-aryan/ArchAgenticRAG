import Logo from "@/components/logo.svg";
import Image from "next/image";
import Link from "next/link";
import { Github } from "lucide-react";

export function Header() {
  const githubUrl = "https://github.com/Kain-90/RAG-Play";
  return (
    <nav className="fixed top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="container max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 flex h-16 items-center justify-between gap-2">
        <div className="flex items-center gap-3 sm:gap-6 min-w-0">
          <Link className="flex items-center space-x-2 sm:space-x-3 shrink-0" href="/">
            <div className="h-7 w-7 sm:h-8 sm:w-8">
              <Image src={Logo} alt="Logo" className="h-full w-full" />
            </div>
            <span className="font-semibold text-base sm:text-xl whitespace-nowrap">
              ArchAgenticRAG
            </span>
          </Link>
          <div className="flex items-center gap-2.5 sm:gap-4 text-xs sm:text-sm font-medium whitespace-nowrap overflow-x-auto">
            <Link
              href="/playground"
              className="text-foreground/80 hover:text-foreground transition-colors"
            >
              <span className="sm:hidden">Playground</span>
              <span className="hidden sm:inline">Five RAG Playground</span>
            </Link>
            <Link
              href="/experiment"
              className="text-foreground/60 hover:text-foreground transition-colors"
            >
              <span className="sm:hidden">Lab</span>
              <span className="hidden sm:inline">Pipeline Lab</span>
            </Link>
          </div>
        </div>

        <Link
          href={githubUrl}
          target="_blank"
          rel="noopener nofollow"
          className="flex items-center space-x-2 text-foreground/60 hover:text-foreground transition-colors shrink-0"
          aria-label="View on GitHub"
        >
          <Github className="h-5 w-5 sm:h-6 sm:w-6" />
        </Link>
      </div>
    </nav>
  );
}
