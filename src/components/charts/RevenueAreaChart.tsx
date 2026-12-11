'use client';

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatINR } from '@/lib/utils';
import { CHART } from './theme';

export interface RevenuePoint {
  day: string;
  totalRevenue: number;
  aiAttributed: number;
}

/** Total vs AI-attributed revenue by day. Loaded lazily: recharts is the heaviest dependency on the dashboard. */
export default function RevenueAreaChart({ data }: { data: RevenuePoint[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 10, right: 4, left: -16, bottom: 0 }}>
        <defs>
          <linearGradient id="fillAi" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART.ai} stopOpacity={0.55} />
            <stop offset="100%" stopColor={CHART.ai} stopOpacity={0.05} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke={CHART.grid} />
        <XAxis dataKey="day" axisLine={false} tickLine={false} tick={CHART.tick} dy={8} />
        <YAxis axisLine={false} tickLine={false} tick={CHART.tick} tickFormatter={(v) => `₹${v / 1000}k`} />
        <Tooltip formatter={(value: any) => [formatINR(Number(value)), '']} {...CHART.tooltip} />
        <Area type="monotone" dataKey="totalRevenue" name="All revenue" stroke={CHART.ink} strokeWidth={1.75} fill="none" />
        <Area type="monotone" dataKey="aiAttributed" name="From agents" stroke="#cf9748" strokeWidth={1.75} fill="url(#fillAi)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}
