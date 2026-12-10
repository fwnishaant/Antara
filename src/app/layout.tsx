import type { Metadata } from 'next';
import { JetBrains_Mono, Newsreader, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

// Self-hosted at build time: no render-blocking request to Google Fonts on first paint.
const sans = Plus_Jakarta_Sans({ subsets: ['latin'], weight: ['300', '400', '500', '600', '700', '800'], variable: '--font-sans', display: 'swap' });
const serif = Newsreader({ subsets: ['latin'], style: ['italic'], weight: ['400', '500'], variable: '--font-serif', display: 'swap', adjustFontFallback: false }); // Next has no metrics for Newsreader: without this the build crashes
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'ANTARA — The Agent Between Intention and Action',
  description: 'Autonomous AI growth engine & agentic commerce platform for online merchants. Convert intent into revenue with 5 specialized AI agents.',
  keywords: ['ANTARA', 'Agentic Commerce', 'AI Growth Engine', 'Razorpay', 'Payment Link Recovery', 'Fintech AI'],
  authors: [{ name: 'ANTARA Team' }],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`light scroll-smooth ${sans.variable} ${serif.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-[#faf9f6] text-[#111318] antialiased selection:bg-teal-100 selection:text-teal-900">
        {children}
      </body>
    </html>
  );
}
