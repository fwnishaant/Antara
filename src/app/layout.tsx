import type { Metadata } from 'next';
import { JetBrains_Mono, Poppins } from 'next/font/google';
import './globals.css';

// Self-hosted at build time: no render-blocking request to Google Fonts on first paint.
const sans = Poppins({ subsets: ['latin'], weight: ['300', '400'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['400'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'Antara: find out if your AI actually sells',
  description:
    'Shopping agents on one side of a store, a holdout that never sees them on the other, and an always-valid interval that says whether the difference is real.',
  keywords: ['Antara', 'A/B holdout', 'AI shopping agents', 'always-valid confidence interval', 'Razorpay'],
  authors: [{ name: 'Nishant Tubnani' }],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`scroll-smooth ${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-paper text-ink font-light antialiased">{children}</body>
    </html>
  );
}
