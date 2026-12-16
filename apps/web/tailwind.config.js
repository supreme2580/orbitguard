/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // OrbitGuard Design Tokens
        bg: '#0b0e0c',
        surface: '#111613',
        'surface-raised': '#171e19',
        'surface-hover': '#1d2620',
        border: '#28332c',
        'border-strong': '#39473d',
        text: '#f0f4ef',
        'text-secondary': '#a2aea5',
        'text-muted': '#718076',
        accent: '#c6f36a',
        'accent-ink': '#10170a',
        success: '#8bd6a0',
        warning: '#e8bd72',
        danger: '#ee7e7e',
        focus: '#d9ff8d',
      },
      fontFamily: {
        sans: ['Instrument Sans', 'system-ui', 'sans-serif'],
        mono: ['IBM Plex Mono', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        'tabular': ['0.875rem', { lineHeight: '1.5', fontVariantNumeric: 'tabular' }],
      },
      spacing: {
        'sidebar': '224px',
        'header': '64px',
      },
      borderRadius: {
        'control': '8px',
        'panel': '10px',
      },
      transitionDuration: {
        'fast': '140ms',
        'normal': '200ms',
      },
      transitionTimingFunction: {
        'default': 'cubic-bezier(0.4, 0, 0.2, 1)',
      },
    },
  },
  plugins: [],
}
