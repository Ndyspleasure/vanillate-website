/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Brand tokens Vanillate Studio
        ink: {
          950: '#0B0A0E', // Deepest bg (dark mode)
          900: '#111015',
          800: '#1A1820',
          700: '#26232E',
          600: '#3A3644',
          500: '#565162', // Muted text (label/hint) di light mode
          400: '#746E82', // Muted-halus / ikon sekunder
        },
        cream: {
          50: '#FBF8F1',  // Body text on dark / bg on light
          100: '#F5EFE0', // Primary cream (vanilla nod)
          200: '#E8DFC7',
          300: '#C9BE9E',
        },
        amber: {
          300: '#F7D488',
          400: '#F3C158',
          500: '#E8B84A', // Signature accent
          600: '#C99A2E',
          700: '#9E7418', // Aksen gelap untuk teks di light mode (kontras lebih baik)
        },
        teal: {
          300: '#93D5CC',
          400: '#6BC3B8',
          500: '#4FA89D', // Secondary accent
          600: '#3E8A80',
          700: '#316E66',
        },
      },
      // Khusus warna TEKS (bukan latar atau garis): emas dan teal merek terlalu
      // terang untuk tulisan di latar krem (2,4:1 dan 3,9:1). Dua nada ini lolos
      // 4,5:1. Di mode gelap teks tetap memakai varian dark:text-amber-400/500.
      textColor: {
        amber: { 600: '#7F5C10', 700: '#7A5810' },
        teal: { 500: '#316E66', 600: '#316E66' },
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      letterSpacing: {
        tightest: '-0.04em',
      },
      maxWidth: {
        prose: '68ch',
      },
      animation: {
        // Entrance halus (easeOutExpo) — sama dengan bahasa gerak komponen lain
        // supaya kemunculan tidak terasa kaku/patah.
        'fade-up': 'fadeUp 0.85s cubic-bezier(0.16, 1, 0.3, 1) both',
        // Animasi highlight event di beranda. Semua otomatis dinonaktifkan
        // saat prefers-reduced-motion (lihat global.css).
        float: 'float 3.6s ease-in-out infinite',
        'glow-pulse': 'glowPulse 3.2s ease-in-out infinite',
        ping: 'ping 1.8s cubic-bezier(0, 0, 0.2, 1) infinite',
        shimmer: 'shimmer 2.8s ease-in-out infinite',
      },
      keyframes: {
        fadeUp: {
          from: { opacity: '0', transform: 'translateY(16px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        // Ikon event mengambang naik-turun halus.
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-6px)' },
        },
        // Cahaya aksen di kartu event berdenyut pelan.
        glowPulse: {
          '0%, 100%': { opacity: '0.25' },
          '50%': { opacity: '0.55' },
        },
        // Titik "LIVE" memancar.
        ping: {
          '75%, 100%': { transform: 'scale(2.2)', opacity: '0' },
        },
        // Sheen bergerak melintasi badge.
        shimmer: {
          '0%': { transform: 'translateX(-120%)' },
          '60%, 100%': { transform: 'translateX(220%)' },
        },
      },
    },
  },
  plugins: [],
};
