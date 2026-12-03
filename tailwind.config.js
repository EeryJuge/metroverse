/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['Figtree', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'] },
      colors: { ink: '#14161a', paper: '#ffffff', mist: '#f2f3f5', accent: '#0a5cff' },
      boxShadow: { float: '0 6px 24px rgba(20,22,26,.14), 0 1px 3px rgba(20,22,26,.10)' },
    },
  },
  plugins: [],
};
