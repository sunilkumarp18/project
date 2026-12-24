/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#0B1315',
        card: '#172326',
        surface: {
          DEFAULT: '#111B1E',
          raised: '#223237',
        },
        ink: {
          DEFAULT: '#F6EFE2',
          soft: '#D2C8B8',
          muted: '#A8A99F',
          faint: '#8E9892',
        },
        line: {
          DEFAULT: '#35464B',
          soft: '#28373C',
        },
        mist: {
          DEFAULT: '#223238',
          deep: '#2A3B42',
          line: '#455B64',
        },
        steel: {
          DEFAULT: '#8FB7C9',
          soft: '#6F98AB',
        },
        coral: {
          DEFAULT: '#F07F5E',
          soft: '#3E2722',
        },
        gold: {
          DEFAULT: '#E4B56C',
          soft: '#3A2D1D',
        },
        moss: {
          DEFAULT: '#7FC49A',
          soft: '#1F3529',
        },
      },
      fontFamily: {
        sans: ['"Manrope Variable"', 'Manrope', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Fraunces Variable"', 'Fraunces', 'Georgia', 'serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(0, 0, 0, 0.34), 0 24px 52px -32px rgba(0, 0, 0, 0.82)',
        lift: '0 2px 4px rgba(0, 0, 0, 0.38), 0 30px 56px -26px rgba(0, 0, 0, 0.86)',
        bar: '0 -14px 34px -24px rgba(0, 0, 0, 0.86)',
        inset: 'inset 0 1px 2px rgba(0, 0, 0, 0.4)',
        sheet: '0 1px 0 rgba(255, 255, 255, 0.035), 0 28px 56px -38px rgba(0, 0, 0, 0.86)',
      },
      keyframes: {
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        floatSoft: {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-4px)' },
        },
      },
      animation: {
        shimmer: 'shimmer 1.6s linear infinite',
        floatSoft: 'floatSoft 4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
