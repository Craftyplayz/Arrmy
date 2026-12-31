import type { NextConfig } from 'next'

const config: NextConfig = {
  output: 'standalone',
  // the migrations are read from disk at runtime, which tracing can't see
  outputFileTracingIncludes: { '/*': ['./src/db/migrations/*.sql'] },
}

export default config
