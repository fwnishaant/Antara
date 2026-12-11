import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Join class names, letting later Tailwind classes win over earlier ones. */
export const cx = (...v: ClassValue[]) => twMerge(clsx(v));
