/** @type {import('tailwindcss').Config} */

/*
 * The redesign's theme (docs/superpowers/specs/2026-12-11-strata-redesign-design.md).
 * Named tokens (ink, stone, honey...) are for new code. The stock scales the older pages use
 * (zinc, teal, amber, emerald, rose, red...) are remapped onto the same warm palette, so every
 * page shares one look without hand-editing every class.
 */

// Warm neutral ramp: paper to ink.
const warm = {
  50: '#f7f6f2', 100: '#f2f1ec', 200: '#e6e4dc', 300: '#d3d0c6', 400: '#a9a8a2',
  500: '#7a7973', 600: '#5c5b56', 700: '#3d3c38', 800: '#2b2b27', 900: '#131311', 950: '#0b0b0a',
};
// Forest: the one dark accent, for actions and "good" on light pages.
const forest = {
  50: '#eef2ef', 100: '#dce6df', 200: '#bccdc1', 300: '#93ad9b', 400: '#6a8c75', 500: '#4a6e57',
  600: '#2a4d3b', 700: '#1d3a2c', 800: '#16302a', 900: '#10241f', 950: '#0a1714',
};
// Honey and sand: highlights, "AI" series, warnings in progress.
const honey = {
  50: '#fdf7ec', 100: '#fbecd3', 200: '#f8deb3', 300: '#f4cb8d', 400: '#e9b56a', 500: '#cf9748',
  600: '#a8772f', 700: '#7d5722', 800: '#5a3e19', 900: '#3a2810', 950: '#241808',
};
// Clay and rust: errors, failed payments, the holdout series.
const clay = {
  50: '#f9f0ec', 100: '#f2dfd7', 200: '#e6c2b4', 300: '#d6a493', 400: '#c58a79', 500: '#a96a59',
  600: '#8e4f42', 700: '#733e33', 800: '#5a3028', 900: '#3a1f19', 950: '#2b0f05',
};

module.exports = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#131311', 2: '#2b2b27' },
        paper: '#ffffff',
        stone: '#f2f1ec',
        cream: '#f1f0ec',
        honey: { DEFAULT: '#f4cb8d', ...honey },
        forest: { DEFAULT: '#1d3a2c', ...forest },
        clay: { DEFAULT: '#c58a79', ...clay },
        rust: '#8e4f42',
        blush: '#ead9ce',
        sand: '#e0cfa5',
        mute: { DEFAULT: '#666666', dark: '#c9c8c2' },
        // Stock scales, remapped.
        zinc: warm, slate: warm, gray: warm, neutral: warm,
        teal: forest, emerald: forest, green: forest, cyan: forest,
        amber: honey, yellow: honey, orange: honey,
        rose: clay, red: clay, pink: clay,
        purple: warm, indigo: warm, violet: warm, blue: forest, sky: forest,
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'Poppins', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['var(--font-mono)', 'JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      fontWeight: {
        // Two weights only: 300 for text, 400 for emphasis.
        medium: '400', semibold: '400', bold: '400', extrabold: '400', black: '400',
      },
      boxShadow: {
        // Flat: depth comes from surfaces and hairlines.
        subtle: 'none', xs: 'none', sm: 'none', DEFAULT: 'none', md: 'none', lg: 'none',
        xl: 'none', '2xl': 'none', float: 'none', card: 'none', inner: 'none',
      },
      borderRadius: {
        lg: '10px',
        xl: '12px',
        '2xl': '18px',
        '3xl': '24px',
      },
      transitionTimingFunction: {
        DEFAULT: 'cubic-bezier(.22,1,.36,1)',
        out: 'cubic-bezier(.22,1,.36,1)',
      },
      letterSpacing: {
        tightest: '-0.045em',
        display: '-0.03em',
      },
    },
  },
  plugins: [],
};
