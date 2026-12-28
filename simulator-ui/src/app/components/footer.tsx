import Link from "next/link";
import { SITE } from "@/app/site";

const LINK_CLASS = "font-medium text-foreground underline underline-offset-4 hover:text-primary";

export function Footer() {
  return (
    <footer className="border-t bg-background-secondary">
      <div className="container flex flex-col gap-3 py-8 text-sm text-subtle sm:flex-row sm:items-center sm:justify-between">
        <p>
          Made by {SITE.author}. Code on{" "}
          <a href={SITE.repository} target="_blank" rel="noreferrer" className={LINK_CLASS}>
            GitHub
          </a>
          .
        </p>
        <Link href="/credits" className="hover:text-foreground">
          Open source credits
        </Link>
      </div>
    </footer>
  );
}
