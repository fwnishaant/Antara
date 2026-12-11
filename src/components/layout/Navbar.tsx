'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ShoppingBag } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Logo } from '@/components/common/Logo';
import { DemoBanner } from '@/components/common/DemoBanner';
import { recordExposure } from '@/lib/api/arm';
import { getSessionId } from '@/lib/session';

/** Store pages a shopper can see AI on: visiting one enters the session into the holdout experiment. */
const STORE_PATHS = ['/shop', '/cart', '/checkout'];

export const Navbar: React.FC = () => {
  const pathname = usePathname();

  const isMerchantDashboard = pathname?.startsWith('/dashboard');
  const isStorePage = STORE_PATHS.some((p) => pathname === p || pathname?.startsWith(`${p}/`));

  useEffect(() => {
    if (isStorePage) void recordExposure(getSessionId());
  }, [isStorePage]);

  const links = [
    { href: '/', label: 'Home', on: pathname === '/' },
    { href: '/shop', label: 'Shop', on: !!pathname?.startsWith('/shop') },
    { href: '/dashboard', label: 'Dashboard', on: !!isMerchantDashboard },
    { href: '/demo', label: 'Demo', on: pathname === '/demo' },
  ];

  return (
    <header className="sticky top-0 z-40 w-full border-b border-ink/[0.08] bg-paper">
      <DemoBanner />
      <div className="max-w-7xl mx-auto grid h-16 grid-cols-[1fr_auto] items-center gap-4 px-4 sm:px-6 md:grid-cols-[1fr_auto_1fr] lg:px-8">
        <Logo />
        <nav className="hidden items-center gap-8 text-sm md:flex">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={l.on ? 'page' : undefined}
              className={`transition-colors ${l.on ? 'text-ink' : 'text-zinc-500 hover:text-ink'}`}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center justify-end gap-2">
          <Link
            href="/cart"
            aria-label="Cart"
            className="grid h-10 w-10 place-items-center rounded-full text-zinc-600 transition-colors hover:bg-stone hover:text-ink"
          >
            <ShoppingBag className="h-[18px] w-[18px]" strokeWidth={1.5} />
          </Link>
          <Button variant="ink" href="/dashboard" className="hidden sm:inline-flex">
            Open the dashboard
          </Button>
        </div>
      </div>
    </header>
  );
};
