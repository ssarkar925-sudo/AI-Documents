/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        desk: '#F4F2EC',
        panel: '#FAF9F6',
        paper: '#FFFFFF',
        stoneLine: '#E5E1D8',
        ink: '#18181B',
        muted: '#57534E',
        subtle: '#78716C',
        accent: '#059669',
        warn: '#D97706',
        danger: '#B91C1C',
      },
      fontFamily: {
        sans: ['Plus Jakarta Sans', 'Segoe UI', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['Fraunces', 'Georgia', 'serif'],
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
