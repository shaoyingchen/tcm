/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      boxShadow: {
        emerald: '0 10px 30px rgba(16,185,129,0.25)',
      },
    },
  },
  plugins: [],
}
