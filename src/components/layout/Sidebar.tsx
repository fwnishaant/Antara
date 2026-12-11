'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  BrainCircuit,
  Users,
  Package,
  ShoppingBag,
  CreditCard,
  Target,
  LineChart,
  FlaskConical,
  Activity,
  Settings,
  ArrowLeft,
  Store,
} from 'lucide-react';
import { prefetchPage } from '@/lib/api/prefetch';
import { Logo } from '@/components/common/Logo';

const NAV_ITEMS = [
  { name: 'Overview', href: '/dashboard', icon: LayoutDashboard },
  { name: 'Agents', href: '/dashboard/agents', icon: BrainCircuit, badge: '5' },
  { name: 'Customers', href: '/dashboard/customers', icon: Users },
  { name: 'Products', href: '/dashboard/products', icon: Package },
  { name: 'Orders', href: '/dashboard/orders', icon: ShoppingBag },
  { name: 'Payments', href: '/dashboard/payments', icon: CreditCard, },
  { name: 'Campaigns', href: '/dashboard/campaigns', icon: Target },
  { name: 'Analytics', href: '/dashboard/analytics', icon: LineChart },
  { name: 'Experiment', href: '/dashboard/experiment', icon: FlaskConical },
  { name: 'Activity', href: '/dashboard/activity', icon: Activity },
  { name: 'Settings', href: '/dashboard/settings', icon: Settings },
];

const isActiveFor = (href: string, pathname: string | null) =>
  href === '/dashboard' ? pathname === '/dashboard' || pathname === '/dashboard/overview' : !!pathname?.startsWith(href);

/** The same dashboard links as a scrollable row, for screens too narrow for the sidebar. */
export const DashboardMobileNav: React.FC = () => {
  const pathname = usePathname();
  return (
    <nav className="md:hidden flex gap-1 overflow-x-auto bg-ink px-4 py-3">
      {NAV_ITEMS.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          onTouchStart={() => prefetchPage(item.href)}
          onMouseEnter={() => prefetchPage(item.href)}
          className={`shrink-0 h-9 inline-flex items-center rounded-full px-4 text-[13px] transition-colors ${
            isActiveFor(item.href, pathname) ? 'bg-cream text-ink' : 'text-zinc-400 hover:text-cream'
          }`}
        >
          {item.name}
        </Link>
      ))}
    </nav>
  );
};

export const Sidebar: React.FC = () => {
  const pathname = usePathname();

  return (
    <aside className="hidden md:flex w-[248px] shrink-0 flex-col justify-between h-screen sticky top-0 bg-ink text-cream">
      <div className="overflow-y-auto px-3 pt-6">
        <div className="px-3 pb-8">
          <Logo tone="dark" href="/dashboard" />
        </div>
        <span className="block px-3 pb-2 text-[12px] text-zinc-500">Store</span>
        <div className="space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = isActiveFor(item.href, pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                onMouseEnter={() => prefetchPage(item.href)}
                onFocus={() => prefetchPage(item.href)}
                className={`relative flex h-9 items-center justify-between rounded-xl px-3 text-[14px] transition-colors ${
                  isActive ? 'bg-ink-2 text-cream' : 'text-zinc-400 hover:bg-ink-2/60 hover:text-cream'
                }`}
              >
                {isActive && <span aria-hidden className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-honey" />}
                <span className="flex items-center gap-3">
                  <Icon className="h-[17px] w-[17px]" strokeWidth={1.5} />
                  {item.name}
                </span>
                {item.badge && <span className="font-mono text-[12px] text-zinc-500">{item.badge}</span>}
              </Link>
            );
          })}
        </div>
      </div>

      <div className="space-y-1 border-t border-cream/[0.08] px-3 py-4">
        <div className="px-3 pb-2">
          <div className="text-[13px] text-cream">AeroCraft store</div>
          <div className="text-[12px] text-zinc-500">Demo store · agents on level 2</div>
        </div>
        <Link href="/shop" className="flex h-9 items-center gap-3 rounded-xl px-3 text-[14px] text-zinc-400 transition-colors hover:bg-ink-2/60 hover:text-cream">
          <Store className="h-[17px] w-[17px]" strokeWidth={1.5} />
          Storefront
        </Link>
        <Link href="/" className="flex h-9 items-center gap-3 rounded-xl px-3 text-[14px] text-zinc-400 transition-colors hover:bg-ink-2/60 hover:text-cream">
          <ArrowLeft className="h-[17px] w-[17px]" strokeWidth={1.5} />
          Back to the site
        </Link>
      </div>
    </aside>
  );
};
