/**
 * Where to draw a lift's interval on a horizontal track (all values in percent of the width).
 * The axis is symmetric around zero and always contains the whole interval, so the zero line
 * sits in the middle and the reader sees at a glance which side of it the interval falls on.
 */
export interface IntervalInput {
  lo: number;
  hi: number;
  est: number;
}

export interface IntervalGeometry {
  zero: number;
  left: number;
  width: number;
  dot: number;
  /** True when the whole interval is on one side of zero: the lift (or loss) is significant. */
  clearsZero: boolean;
}

export function intervalGeometry({ lo, hi, est }: IntervalInput, pad = 0.15): IntervalGeometry {
  const reach = Math.max(Math.abs(lo), Math.abs(hi), Math.abs(est), 1e-9) * (1 + pad);
  const at = (v: number) => Math.min(100, Math.max(0, 50 + (v / reach) * 50));
  const left = at(Math.min(lo, hi));
  const right = at(Math.max(lo, hi));
  return {
    zero: 50,
    left,
    width: Math.max(right - left, 0),
    dot: at(est),
    clearsZero: lo > 0 || hi < 0,
  };
}
