import type { Config } from 'tailwindcss'

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#F59E0B',
          hover: '#D97706',
        },
        cream: '#FFFBF0',
        surface: '#FFFFFF',
        ink: '#0A0A0A',
        muted: '#525252',
        border: '#E5E0D5',
        danger: '#DC2626',
      },
    },
  },
  plugins: [],
}

export default config
