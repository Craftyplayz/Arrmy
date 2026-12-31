import type { MetadataRoute } from 'next'

// Served as /manifest.webmanifest. The colours are --bg in globals.css.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Arrmy', short_name: 'Arrmy', start_url: '/', display: 'standalone', background_color: '#0a0a0b', theme_color: '#0a0a0b',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
