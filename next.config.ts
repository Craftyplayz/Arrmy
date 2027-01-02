import type { NextConfig } from 'next'

const config: NextConfig = {
  output: 'standalone',
  // the migrations are read from disk at runtime, which tracing can't see
  outputFileTracingIncludes: { '/*': ['./src/db/migrations/*.sql'] },
  poweredByHeader: false,
  // files in public/ are sent with max-age=0 otherwise, so every visit asked for the icons again
  headers: async () => [{ source: '/:icon(icon-.*\\.png)', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800' }] }],
}

export default config
