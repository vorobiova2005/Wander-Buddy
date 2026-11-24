import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The one version of the app: the repository's VERSION file (the server reads the same file).
const appVersion = readFileSync(new URL('../VERSION', import.meta.url), 'utf-8').trim()

// Where /api goes: the API server - the compose service in Docker (set at build time in the Dockerfile),
// `npm run dev:server` in development.
const apiUrl = process.env.API_URL ?? 'http://localhost:8080'

/** @type {import('next').NextConfig} */
const config = {
  // A self-contained server (node web/server.js) with only the files it needs - the Docker image of the web.
  output: 'standalone',
  // npm workspaces: the dependencies live in Code/node_modules, one level up.
  outputFileTracingRoot: fileURLToPath(new URL('..', import.meta.url)),
  env: { NEXT_PUBLIC_APP_VERSION: appVersion },
  poweredByHeader: false,
  // The browser sees one origin: /api/* is passed on to the API server, so the site needs no CORS.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }]
  },
  experimental: {
    // The verdict may take the towns' lookups plus the AI's 40 s budget: wait as long as nginx did (90 s).
    proxyTimeout: 90_000,
  },
}

export default config
