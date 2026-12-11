import React from 'react';
import Link from 'next/link';
import { cx } from './cx';

type Variant = 'cream' | 'ink' | 'line' | 'line-dark' | 'ghost';
type Size = 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 rounded-full font-normal whitespace-nowrap transition-colors duration-200 disabled:opacity-40 disabled:pointer-events-none';
const variants: Record<Variant, string> = {
  cream: 'bg-cream text-[#090908] hover:bg-white',
  ink: 'bg-ink text-cream hover:bg-black',
  line: 'border border-ink/15 text-ink hover:border-ink/40',
  'line-dark': 'border border-cream/15 text-cream hover:border-cream/40',
  ghost: 'text-ink/70 hover:text-ink',
};
const sizes: Record<Size, string> = { md: 'h-10 px-5 text-sm', lg: 'h-12 px-6 text-sm' };

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  href?: string;
}

/** The one button: pills in four tones. Renders a link when given an href. */
export function Button({ variant = 'ink', size = 'md', href, className, children, ...rest }: ButtonProps) {
  const cls = cx(base, variants[variant], variant === 'ghost' ? 'h-auto px-0' : sizes[size], className);
  if (href) {
    const external = /^https?:/.test(href);
    return (
      <Link href={href} className={cls} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>
        {children}
      </Link>
    );
  }
  return (
    <button className={cls} {...rest}>
      {children}
    </button>
  );
}
