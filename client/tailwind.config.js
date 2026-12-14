/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        desk: '#F1F5F9',
        panel: '#F8FAFC',
        paper: '#FFFFFF',
        ink: '#0F172A',
        muted: '#475569',
        hairline: '#E2E8F0',
        cta: '#2563EB',
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
