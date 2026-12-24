import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages publica em /missao-diaria/, por isso a base é configurável.
const raw = process.env.BASE_PATH ?? '/'
const base = raw.endsWith('/') ? raw : `${raw}/`

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'pwa-maskable-512.png'],
      manifest: {
        id: base,
        name: 'Missão Diária',
        short_name: 'Missão Diária',
        description: 'Check-ins rápidos, água, sono e XP do dia, direto no aparelho.',
        lang: 'pt-BR',
        dir: 'ltr',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        background_color: '#f8f6f2',
        theme_color: '#f8f6f2',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        // o leitor de PDF da Dieta (pdf.js, cerca de 1,8 MB com o worker) só é usado ao importar um plano: fica fora do
        // cache inicial e entra no cache na primeira vez que for usado (os nomes têm hash, então CacheFirst é seguro)
        globIgnores: ['**/assets/pdf-*.js', '**/assets/pdf.worker*'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/assets\/pdf(-|\.worker)/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'leitor-pdf', expiration: { maxEntries: 4 } },
          },
        ],
        navigateFallback: `${base}index.html`,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
