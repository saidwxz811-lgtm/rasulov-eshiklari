/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ivory: '#F5F2EC',
        sand: { light: '#F5F2EC' },
        charcoal: {
          DEFAULT: '#171512',
          400: '#6B625A',
          600: '#3A3530',
          800: '#201D1A',
        },
        bronze: {
          50: '#FAF6EF',
          100: '#F1E6D2',
          300: '#CBA76A',
          400: '#B98C52',
          500: '#A8793E',
          600: '#8F6431',
          700: '#734F27',
        },
      },
      fontFamily: {
        display: ['Manrope', 'sans-serif'],
        body: ['Inter', 'sans-serif'],
      },
      letterSpacing: {
        widest2: '0.28em',
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(24px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        heroLine: {
          '0%': { transform: 'scaleX(0)' },
          '100%': { transform: 'scaleX(1)' },
        },
        heroZoom: {
          '0%': { transform: 'scale(1.08)' },
          '100%': { transform: 'scale(1)' },
        },
      },
      animation: {
        fadeUp: 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        heroLine: 'heroLine 0.9s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        heroZoom: 'heroZoom 1.8s cubic-bezier(0.16, 1, 0.3, 1) forwards',
      },
    },
  },
  plugins: [],
}
