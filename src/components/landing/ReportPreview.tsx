'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { intervalGeometry } from '@/lib/intervalGeometry';

/*
 * A framed preview of the experiment report, the product's main screen, on the dark landing page.
 * The figures are a fixed sample from a simulated run, labelled as such; the real report is one
 * click away.
 */
const ROWS = [
  { name: 'Conversion', lo: 0.4, hi: 3.8, est: 2.1, text: '+2.1 pts', range: '[0.4, 3.8]' },
  { name: 'Order value', lo: -61, hi: 229, est: 84, text: '+₹84', range: '[−61, 229]' },
  { name: 'Revenue per session', lo: 1.1, hi: 24, est: 12.4, text: '+₹12.4', range: '[1.1, 24.0]' },
];
const FIGURES = [
  { label: 'Sessions', value: '12,480', note: 'AI 9,986 · holdout 2,494' },
  { label: 'Conversion, AI group', value: '6.8%', note: '+2.1 pts vs holdout' },
  { label: 'Order value, AI group', value: '₹1,942', note: '+₹84 vs holdout' },
  { label: 'Recovered payments', value: '₹38.2k', note: '41 of 63 failed checkouts' },
];
const ease = [0.22, 1, 0.36, 1] as const;

export function ReportPreview() {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 48 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 1.1, ease }}
      className="overflow-hidden rounded-3xl border border-cream/10 bg-[#1a1a18] p-2"
    >
      <div className="flex h-9 items-center gap-2 px-4" aria-hidden>
        <span className="h-2.5 w-2.5 rounded-full bg-cream/15" />
        <span className="h-2.5 w-2.5 rounded-full bg-cream/15" />
        <span className="h-2.5 w-2.5 rounded-full bg-cream/15" />
        <span className="ml-4 hidden font-mono text-[12px] text-zinc-500 sm:inline">antara / dashboard / experiment</span>
      </div>
      <div className="rounded-2xl bg-paper p-6 text-ink sm:p-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-[13px] text-zinc-600">Experiment report · holdout 20% · simulated shoppers</div>
            <p className="mt-3 max-w-3xl text-[22px] font-light leading-snug tracking-[-0.01em] sm:text-[28px]">
              AI shoppers convert{' '}
              <span className="bg-[linear-gradient(transparent_62%,#f4cb8d_62%)]">2.1 points better</span> than the
              holdout. The 95% interval runs from 0.4 to 3.8 points, so the lift is real.
            </p>
          </div>
        </div>

        <div className="mt-8 rounded-2xl bg-stone px-6 py-2">
          {ROWS.map((r, i) => {
            const g = intervalGeometry(r);
            return (
              <div
                key={r.name}
                className={`grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-3 py-4 lg:grid-cols-[180px_1fr_170px] ${i ? 'border-t border-ink/10' : ''}`}
              >
                <span className="text-sm font-normal">{r.name}</span>
                <div className="relative order-last col-span-2 h-7 lg:order-none lg:col-span-1" aria-hidden>
                  <span className="absolute inset-x-0 top-1/2 h-px bg-ink/15" />
                  <span className="absolute top-0.5 bottom-0.5 w-px bg-ink" style={{ left: `${g.zero}%` }} />
                  <motion.span
                    className="absolute top-[9px] h-2.5 origin-left rounded-full"
                    style={{ left: `${g.left}%`, width: `${g.width}%`, background: g.clearsZero ? '#1d3a2c' : '#f4cb8d' }}
                    initial={reduce ? false : { scaleX: 0 }}
                    whileInView={{ scaleX: 1 }}
                    viewport={{ once: true }}
                    transition={{ duration: 1.1, delay: 0.3 + i * 0.12, ease }}
                  />
                  <motion.span
                    className="absolute top-[7px] -ml-[7px] h-3.5 w-3.5 rounded-full bg-ink"
                    style={{ left: `${g.dot}%` }}
                    initial={reduce ? false : { opacity: 0 }}
                    whileInView={{ opacity: 1 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.4, delay: 1.1 + i * 0.12 }}
                  />
                </div>
                <span className="text-right font-mono text-[13px] text-zinc-600">
                  <span className="text-ink">{r.text}</span> {r.range}
                </span>
              </div>
            );
          })}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-zinc-600">
          <span className="inline-flex items-center gap-2 text-ink">
            <span className="h-2 w-2 rounded-full bg-forest-500" aria-hidden />
            Split check passed
          </span>
          <span>80.1% / 19.9% against a planned 80 / 20</span>
          <span className="inline-flex items-center gap-2">
            <span className="h-2 w-4 rounded-full bg-forest" aria-hidden /> clears zero
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-2 w-4 rounded-full bg-honey" aria-hidden /> includes zero
          </span>
        </div>

        <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {FIGURES.map((f) => (
            <div key={f.label} className="rounded-2xl border border-ink/[0.08] p-5">
              <div className="text-[13px] text-zinc-600">{f.label}</div>
              <div className="mt-2 text-[28px] font-light leading-none tracking-[-0.02em] tabular-nums">{f.value}</div>
              <div className="mt-2 text-[12px] text-zinc-600">{f.note}</div>
            </div>
          ))}
        </div>
      </div>
    </motion.div>
  );
}
