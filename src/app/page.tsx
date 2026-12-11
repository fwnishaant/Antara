import React from 'react';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Reveal } from '@/components/ui/Reveal';
import { LandingNav } from '@/components/landing/LandingNav';
import { ARCHITECTURE_URL, EMAIL, LINKEDIN_URL, REPO_URL } from '@/lib/links';
import { HeroRibbons } from '@/components/landing/HeroRibbons';
import { Contours } from '@/components/landing/Contours';
import { Statement } from '@/components/landing/Statement';
import { AgentsSlider, type SliderAgent } from '@/components/landing/AgentsSlider';
import { ReportPreview } from '@/components/landing/ReportPreview';

const PRINCIPLES = [
  {
    title: 'A holdout that never sees AI',
    body: 'Every visitor is assigned once. One group gets the agents and the other is left alone, so the comparison stays fair.',
  },
  {
    title: 'An interval you can check daily',
    body: 'Always-valid intervals mean looking every morning doesn’t inflate false wins, and a split check flags a broken holdout.',
  },
  {
    title: 'Runs with zero keys',
    body: 'Clone it and it works, with an in-memory store, simulated payments and rules standing in for the model.',
  },
];

const lines = (n: number, step: number, stroke: string) =>
  Array.from({ length: n }, (_, i) => <line key={i} x1={`${i * step}%`} x2={`${i * step}%`} y1="0" y2="100%" stroke={stroke} />);

const AGENTS: SliderAgent[] = [
  {
    name: 'Intent',
    job: 'Reads what a shopper is after',
    meta: 'Reads views and searches, writes an intent',
    bg: '#e9c27f',
    fg: '#2b0f05',
    art: (
      <>
        <circle cx="74%" cy="34%" r="168" fill="#f2d9ae" />
        <circle cx="74%" cy="34%" r="84" fill="#c58a79" />
      </>
    ),
  },
  {
    name: 'Recommend',
    job: 'Builds the bundle that fits',
    meta: 'Reads intent and the catalogue, writes picks',
    bg: '#ead9ce',
    fg: '#3a1f19',
    art: (
      <>
        <rect x="56%" y="8%" width="160" height="340" rx="80" fill="#d4a493" />
        <rect x="71%" y="24%" width="160" height="340" rx="80" fill="#8e4f42" />
      </>
    ),
  },
  {
    name: 'Growth',
    job: 'Chooses the offer, or none',
    meta: 'Reads the cart and margin, writes an offer',
    bg: '#1d3a2c',
    fg: '#f1f0ec',
    art: (
      <>
        <g strokeOpacity=".10">{lines(16, 6.4, '#f1f0ec')}</g>
        <path d="M0 330 C 260 330 330 150 520 120 S 760 60 800 50 L800 600 L0 600Z" fill="#e0cfa5" />
      </>
    ),
  },
  {
    name: 'Recovery',
    job: 'Rescues a failed payment',
    meta: 'Reads Razorpay events, writes a new link',
    bg: '#22221f',
    fg: '#f1f0ec',
    art: (
      <>
        <g fill="none" stroke="#f1f0ec" strokeOpacity=".12">
          {Array.from({ length: 14 }, (_, i) => (
            <circle key={i} cx="72%" cy="40%" r={24 + i * 16} />
          ))}
        </g>
        <circle cx="72%" cy="40%" r="150" fill="none" stroke="#f4cb8d" strokeWidth="3" strokeDasharray="700 250" />
      </>
    ),
  },
  {
    name: 'Analyst',
    job: 'Says whether any of it worked',
    meta: 'Reads both groups, writes the interval',
    bg: '#f2f1ec',
    fg: '#131311',
    art: (
      <>
        <line x1="8%" x2="94%" y1="40%" y2="40%" stroke="#131311" strokeOpacity=".18" strokeWidth="2" />
        <line x1="30%" x2="30%" y1="26%" y2="54%" stroke="#131311" strokeWidth="2" />
        <rect x="40%" y="35.5%" width="34%" height="36" rx="18" fill="#f4cb8d" />
        <circle cx="57%" cy="40%" r="18" fill="#131311" />
      </>
    ),
  },
];

const STACK = [
  ['App', 'Next.js 14'],
  ['Data and auth', 'Supabase'],
  ['Payments', 'Razorpay, test mode'],
  ['Agents', 'Gemini, with a rules fallback'],
  ['Statistics', 'Always-valid intervals'],
];

const Label = ({ children }: { children: React.ReactNode }) => (
  <span className="mb-5 block text-[13px] text-zinc-400">{children}</span>
);
const H2 = ({ children }: { children: React.ReactNode }) => (
  <h2 className="text-[36px] font-light leading-[1.08] tracking-[-0.03em] sm:text-[48px] lg:text-[60px]">{children}</h2>
);

export default function LandingPage() {
  return (
    <div className="relative overflow-x-clip bg-ink text-cream">
      <Contours />
      <LandingNav />

      {/* Hero */}
      <header className="relative flex min-h-screen flex-col justify-end overflow-hidden pb-16">
        <HeroRibbons className="absolute right-[-30%] top-0 h-full w-[120%] opacity-55 md:right-[-4%] md:w-[66%] md:opacity-100" />
        <div className="relative mx-auto w-full max-w-[1312px] px-5 sm:px-8">
          <h1 className="max-w-[900px] text-[44px] font-light leading-[1.04] tracking-[-0.03em] sm:text-[72px] lg:text-[96px]">
              Find out if your AI <br className="hidden sm:block" />
              actually sells, <span className="text-zinc-500">or</span> <br className="hidden sm:block" />
              <span className="text-zinc-500">just talks</span>.
          </h1>
          <div className="mt-10 flex flex-col items-start justify-between gap-8 md:flex-row md:items-end">
            <Reveal delay={0.08}>
              <p className="max-w-[440px] text-base leading-relaxed text-zinc-400">
                Shopping agents on one side of your store, a holdout that never sees them on the other, and an interval
                that says whether the difference is real.
              </p>
            </Reveal>
            <Reveal delay={0.16} className="flex flex-wrap gap-3">
              <Button variant="cream" size="lg" href="/demo">
                Run the demo <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
              </Button>
              <Button variant="line-dark" size="lg" href="#agents">
                Meet the agents
              </Button>
            </Reveal>
          </div>
        </div>
      </header>

      {/* About */}
      <section id="about" className="relative py-20 md:py-32">
        <div className="mx-auto max-w-[1312px] px-5 sm:px-8">
          <Label>About</Label>
          <Statement text="Most stores add AI and hope it pays. Antara keeps a group of shoppers who never see it, then tells you, with an interval, whether the AI earned its keep." />
          <div className="mt-16 grid gap-8 md:mt-32 md:grid-cols-3">
            {PRINCIPLES.map((p, i) => (
              <Reveal key={p.title} delay={i * 0.08} className="border-t border-cream/[0.14] pt-6">
                <h3 className="text-lg font-normal tracking-[-0.01em]">{p.title}</h3>
                <p className="mt-2 max-w-[340px] text-[15px] leading-relaxed text-zinc-400">{p.body}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Agents */}
      <AgentsSlider
        agents={AGENTS}
        heading={
          <div>
            <Label>Agents</Label>
            <H2>Five agents, one job each.</H2>
          </div>
        }
      />

      {/* The report */}
      <section id="report" className="relative py-20 md:py-32">
        <div className="mx-auto max-w-[1312px] px-5 sm:px-8">
          <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
            <div>
              <Label>The report</Label>
              <H2>
                One sentence. One interval.
                <br />
                <span className="text-zinc-500">One answer.</span>
              </H2>
            </div>
            <p className="max-w-[420px] text-[15px] leading-relaxed text-zinc-400">
              Every morning the merchant reads whether the AI group beat the holdout, by how much, and how sure that is.
              The bars are 95% intervals that stay valid however often you look.
            </p>
          </div>
          <div className="mt-12 md:mt-20">
            <ReportPreview />
          </div>
          <div className="mt-10 flex flex-wrap items-center gap-3">
            <Button variant="cream" size="lg" href="/dashboard/experiment">
              Open the dashboard <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
            </Button>
            <Button variant="line-dark" size="lg" href="/demo">
              Run the demo
            </Button>
            <Link href="/shop" className="ml-2 text-sm text-zinc-400 underline decoration-cream/20 underline-offset-4 transition-colors hover:text-cream">
              or browse the shop
            </Link>
          </div>
        </div>
      </section>

      {/* Built by */}
      <section id="built" className="relative py-20 md:py-32">
        <div className="mx-auto grid max-w-[1312px] items-start gap-12 px-5 sm:px-8 lg:grid-cols-[1.1fr_.9fr] lg:gap-24">
          <div>
            <Label>Built by</Label>
            <Reveal>
              <H2>Designed and built end to end by Nishant.</H2>
            </Reveal>
            <Reveal delay={0.08}>
              <p className="mt-6 max-w-[460px] leading-relaxed text-zinc-400">
                From the statistics to the payment webhooks. Read the code, start with the architecture notes, or get in touch.
              </p>
            </Reveal>
            <Reveal delay={0.16} className="mt-12 grid justify-items-start gap-3">
              <a
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 border-b border-cream/15 pb-1 transition-colors hover:border-cream"
              >
                github.com/fwnishaant/Antara <ArrowUpRight className="h-4 w-4" strokeWidth={1.5} />
              </a>
              <a
                href={LINKEDIN_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 border-b border-cream/15 pb-1 transition-colors hover:border-cream"
              >
                linkedin.com/in/nishant310806 <ArrowUpRight className="h-4 w-4" strokeWidth={1.5} />
              </a>
              <a
                href={`mailto:${EMAIL}`}
                className="inline-flex items-center gap-2 border-b border-cream/15 pb-1 transition-colors hover:border-cream"
              >
                {EMAIL}
              </a>
            </Reveal>
          </div>
          <Reveal delay={0.08} className="rounded-3xl border border-cream/[0.08] bg-[#1a1a18] px-8 pb-8 pt-2">
            {STACK.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b border-cream/[0.08] py-5 text-[15px]">
                <span className="text-zinc-400">{k}</span>
                <span>{v}</span>
              </div>
            ))}
            <Button variant="cream" size="lg" href={ARCHITECTURE_URL} className="mt-8 w-full">
              Read the architecture
            </Button>
          </Reveal>
        </div>
      </section>

      {/* Footer */}
      <footer className="relative overflow-hidden border-t border-cream/[0.08] pb-10 pt-24 text-[13px] text-zinc-500">
        <div className="mx-auto max-w-[1312px] px-5 sm:px-8">
          <div aria-hidden className="mb-12 text-[clamp(120px,22vw,320px)] font-normal leading-[0.8] tracking-[-0.06em] text-cream">
            antara
          </div>
          <div className="flex flex-wrap justify-between gap-6">
            <span>Numbers on this site come from simulated shoppers</span>
            <span className="flex gap-6">
              <a href={REPO_URL} target="_blank" rel="noreferrer" className="transition-colors hover:text-cream">
                GitHub
              </a>
              <a href={ARCHITECTURE_URL} target="_blank" rel="noreferrer" className="transition-colors hover:text-cream">
                Architecture
              </a>
              <a href={LINKEDIN_URL} target="_blank" rel="noreferrer" className="transition-colors hover:text-cream">
                LinkedIn
              </a>
              <a href={`mailto:${EMAIL}`} className="transition-colors hover:text-cream">
                Email
              </a>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
