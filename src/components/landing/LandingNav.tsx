'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Github } from 'lucide-react';
import { Logo } from '@/components/common/Logo';
import { Button } from '@/components/ui/Button';
import { REPO_URL } from '@/lib/links';

const LINKS = [
  { href: '#about', label: 'About' },
  { href: '#agents', label: 'Agents' },
  { href: '#report', label: 'The report' },
  { href: '#built', label: 'Built by' },
];

/** Fixed bar over the dark landing page: clear over the hero, solid with a hairline after it. */
export function LandingNav() {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > window.innerHeight * 0.6);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <nav
      className={`fixed inset-x-0 top-0 z-30 border-b transition-colors duration-500 ${
        solid ? 'border-cream/[0.08] bg-ink/95' : 'border-transparent'
      }`}
    >
      <div className="mx-auto grid h-[72px] max-w-[1312px] grid-cols-[1fr_auto] items-center px-5 sm:px-8 md:grid-cols-[1fr_auto_1fr]">
        <Logo tone="dark" />
        <div className="hidden gap-8 text-sm text-zinc-400 md:flex">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="transition-colors hover:text-cream">
              {l.label}
            </Link>
          ))}
        </div>
        <div className="flex items-center justify-end gap-3">
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            aria-label="Antara on GitHub"
            className="grid h-9 w-9 place-items-center rounded-full text-zinc-400 transition-colors hover:text-cream"
          >
            <Github className="h-[18px] w-[18px]" strokeWidth={1.5} />
          </a>
          <Button variant="cream" href="/demo">
            Run the demo
          </Button>
        </div>
      </div>
    </nav>
  );
}
