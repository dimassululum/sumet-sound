/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        paper: '#F6F5F0',
        sidebar: '#EFEDE7',
        surface: '#FFFFFF',
        subtle: '#EAE7DF',
        ink: '#161614',
        muted: '#6B6963',
        faint: '#9B9890',
        vermilion: {
          DEFAULT: '#E03A3E',
          hover: '#C82D31',
          soft: '#FCEAEA',
        },
      },
      keyframes: {
        floatUp: {
          '0%': { transform: 'translateY(0) scale(0.72)', opacity: '0' },
          '18%': { transform: 'translateY(-18px) scale(1.15)', opacity: '1' },
          '100%': { transform: 'translateY(-210px) scale(0.92)', opacity: '0' },
        },
        eqBar: {
          '0%, 100%': { transform: 'scaleY(0.25)' },
          '50%': { transform: 'scaleY(1)' },
        },
      },
      animation: {
        floatUp: 'floatUp 2.6s cubic-bezier(0.22, 1, 0.36, 1) forwards',
        eqBar1: 'eqBar 0.8s ease-in-out infinite',
        eqBar2: 'eqBar 0.6s ease-in-out 0.15s infinite',
        eqBar3: 'eqBar 0.9s ease-in-out 0.3s infinite',
      },
    },
  },
  plugins: [],
};
