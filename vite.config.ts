import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'word-dungeon-icons',
      transformIndexHtml: (html) =>
        html.replace(
          'rel="apple-touch-icon" href="/pwa-icon.svg"',
          'rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"',
        ),
    },
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeManifestIcons: false,
      manifest: {
        name: 'Word Dungeon',
        short_name: 'Word Dungeon',
        theme_color: '#131126',
        background_color: '#131126',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/dungeon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/dungeon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/pwa-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
          { src: '/dungeon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{html,js,css,woff2,png,svg,json,csv}'],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
      },
    }),
  ],
});
