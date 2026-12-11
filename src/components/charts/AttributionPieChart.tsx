'use client';

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatINR } from '@/lib/utils';
import { CHART } from './theme';

export interface AttributionSlice {
  name: string;
  value: number;
  color: string;
}

/** AI revenue split by channel. Loaded lazily: recharts is the heaviest dependency on the dashboard. */
export default function AttributionPieChart({ data }: { data: AttributionSlice[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie
          data={data}
          cx="50%"
          cy="50%"
          innerRadius={60}
          outerRadius={90}
          paddingAngle={2}
          stroke="none"
          dataKey="value"
        >
          {data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={entry.color} />
          ))}
        </Pie>
        <Tooltip formatter={(value: any) => [formatINR(Number(value)), 'Revenue']} {...CHART.tooltip} />
      </PieChart>
    </ResponsiveContainer>
  );
}
