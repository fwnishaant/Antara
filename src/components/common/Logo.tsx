import React from 'react';
import Link from 'next/link';

/** The wordmark: "antara" in Poppins, nothing else. */
export const Logo: React.FC<{ className?: string; size?: 'sm' | 'md' | 'lg'; tone?: 'light' | 'dark'; href?: string }> = ({
  className = '',
  size = 'md',
  tone = 'light',
  href = '/',
}) => {
  const sizes = { sm: 'text-lg', md: 'text-[22px]', lg: 'text-3xl' };
  return (
    <Link
      href={href}
      aria-label="Antara home"
      className={`inline-block font-normal leading-none tracking-[-0.04em] ${sizes[size]} ${tone === 'dark' ? 'text-cream' : 'text-ink'} ${className}`}
    >
      antara
    </Link>
  );
};
