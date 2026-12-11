/** Shown in a chart's slot while the chart code loads. */
export function ChartPlaceholder() {
  return <div role="status" aria-label="Loading chart" className="h-full w-full rounded-2xl bg-stone" />;
}
