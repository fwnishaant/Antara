/** Chart colors and text styles from the redesign palette, shared by every recharts chart. */
export const CHART = {
  ink: '#131311',
  ai: '#f4cb8d',
  holdout: '#c58a79',
  third: '#e0cfa5',
  forest: '#1d3a2c',
  grid: 'rgba(19,19,17,0.06)',
  tick: { fontSize: 12, fill: '#7a7973', fontFamily: 'var(--font-sans)' },
  /** One ordered set for categorical series: the accent leads, the rest are quiet. */
  series: ['#f4cb8d', '#131311', '#c58a79', '#1d3a2c', '#e0cfa5', '#a9a8a2'],
  tooltip: {
    contentStyle: {
      borderRadius: 12,
      border: '1px solid rgba(19,19,17,0.08)',
      background: '#f2f1ec',
      boxShadow: 'none',
      fontSize: 13,
      fontFamily: 'var(--font-sans)',
    },
    cursor: { stroke: 'rgba(19,19,17,0.15)' },
  },
} as const;
