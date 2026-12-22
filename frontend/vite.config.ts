import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    // La cámara del teléfono exige HTTPS fuera de localhost: `npm run dev:movil`.
    ...(mode === 'movil' ? [basicSsl()] : []),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'SUMOTO Improntas', short_name: 'Improntas', lang: 'es-CO', display: 'standalone',
        theme_color: '#19255b', background_color: '#ffffff',
        icons: [
          ...[192, 512].map((s) => ({ src: `/brand/icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png', purpose: 'any' as const })),
          ...[192, 512].map((s) => ({ src: `/brand/icon-maskable-${s}.png`, sizes: `${s}x${s}`, type: 'image/png', purpose: 'maskable' as const })),
        ],
      },
      workbox: { navigateFallbackDenylist: [/^\/api/], globPatterns: ['**/*.{js,css,html,png,woff2}'] },
    }),
  ],
  server: { proxy: { '/api': 'http://localhost:4000' } },
  preview: { proxy: { '/api': 'http://localhost:4000' } },
}));
