'use client';

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatINR } from '@/lib/utils';

export interface RevenuePoint {
  day: string;
  totalRevenue: number;
  aiAttributed: number;
}

/** Total vs AI-attributed revenue by day. Loaded lazily: recharts is the heaviest dependency on the dashboard. */
export default function RevenueAreaChart({ data }: { data: RevenuePoint[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id="colorTotal" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#18181b" stopOpacity={0.15} />
            <stop offset="95%" stopColor="#18181b" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="colorAi" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#0f766e" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#0f766e" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
        <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} />
        <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} tickFormatter={(v) => `₹${v / 1000}k`} />
        <Tooltip
          formatter={(value: any) => [formatINR(Number(value)), '']}
          contentStyle={{ borderRadius: '12px', borderColor: '#e2e8f0', boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}
        />
        <Area type="monotone" dataKey="totalRevenue" stroke="#18181b" strokeWidth={2.5} fillOpacity={1} fill="url(#colorTotal)" />
        <Area type="monotone" dataKey="aiAttributed" stroke="#0f766e" strokeWidth={2.5} fillOpacity={1} fill="url(#colorAi)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}
