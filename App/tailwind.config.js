/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        outfit: ['Outfit', 'sans-serif'],
      },
      colors: {
        brand: {
          background: '#F8FAFC',
          foreground: '#0F172A',
          header: '#0F172A',
          border: '#E2E8F0',
          muted: '#64748B',
          primary: '#0F172A',
          secondary: '#334155',
          blue: '#0B57D0',
        }
      },
      keyframes: {
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%, 60%': { transform: 'translateX(-8px)' },
          '40%, 80%': { transform: 'translateX(8px)' },
        }
      },
      animation: {
        shake: 'shake 0.35s ease-in-out',
      }
    },
  },
  plugins: [],
}
