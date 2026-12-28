"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Github, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Logo } from "@/app/components/logo";
import { NAV_ITEMS, SITE } from "@/app/site";
import { cn } from "@/lib/utils";

export function Header() {
  const pathname = usePathname();
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  useEffect(() => setIsMenuOpen(false), [pathname]);

  useEffect(() => {
    if (!isMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isMenuOpen]);

  const renderLinks = (className: string) =>
    NAV_ITEMS.map(({ href, label }) => {
      const isActive = pathname === href || pathname.startsWith(`${href}/`);
      return (
        <Link
          key={href}
          href={href}
          aria-current={isActive ? "page" : undefined}
          className={cn(
            "rounded-md px-3 text-sm font-medium transition-colors",
            isActive ? "bg-elevated text-foreground" : "text-subtle hover:text-foreground",
            className
          )}
        >
          {label}
        </Link>
      );
    });

  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b bg-background/90 backdrop-blur">
      <div className="container flex h-[var(--header-height)] items-center gap-6">
        <Link href="/" className="flex shrink-0 items-center gap-2.5 rounded-md">
          <Logo />
          <span className="font-display text-lg font-semibold tracking-tight">{SITE.name}</span>
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
          {renderLinks("py-2")}
        </nav>

        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon" asChild>
            <a href={SITE.repository} target="_blank" rel="noreferrer" aria-label="Source code on GitHub">
              <Github />
            </a>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-expanded={isMenuOpen}
            aria-controls="mobile-nav"
            aria-label={isMenuOpen ? "Close menu" : "Open menu"}
            onClick={() => setIsMenuOpen((open) => !open)}
          >
            {isMenuOpen ? <X /> : <Menu />}
          </Button>
        </div>
      </div>

      {isMenuOpen && (
        <nav
          id="mobile-nav"
          aria-label="Main"
          className="container flex flex-col gap-1 border-t bg-background py-3 lg:hidden"
        >
          {renderLinks("py-3")}
        </nav>
      )}
    </header>
  );
}
