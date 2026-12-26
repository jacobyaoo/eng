import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'word-dungeon-icons',
      transformIndexHtml: () => [
        {
          tag: 'link',
          attrs: { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
        },
        { tag: 'link', attrs: { rel: 'icon', type: 'image/svg+xml', href: '/dungeon.svg' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#131126' } },
      ],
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
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/dungeon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/dungeon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/dungeon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{html,js,css,woff2,png,svg,json}'],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
      },
    }),
  ],
});
