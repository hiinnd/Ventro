import { resolve } from 'node:path';
import { config } from 'dotenv';
import type { NextConfig } from 'next';

// Next can be started through a root workspace script or directly from
// apps/web. Resolve relative to this config file so server-only API settings
// do not disappear in either path.
config({ path: resolve(import.meta.dirname, '../../.env'), quiet: true });
const nextConfig: NextConfig = {
  transpilePackages: ['@ventro/ui'],
  poweredByHeader: false,
  reactStrictMode: true,
  images: { qualities: [75, 85], formats: ['image/webp'] },
  async rewrites() {
    const api = new URL(process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000');
    if (!['http:', 'https:'].includes(api.protocol) || api.username || api.password)
      throw new Error('API_INTERNAL_URL must be a credential-free HTTP(S) URL');
    // Match the slashless browser URL before pages; preserve Engine.IO's trailing
    // slash upstream without triggering Next's canonical-URL redirect on upgrades.
    return {
      beforeFiles: [{ source: '/socket.io', destination: api.origin + '/socket.io/' }],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      {
        source: '/fonts/:font',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      // Capability-bearing pages must not forward their query strings to
      // same-origin navigation or resource requests through Referer.
      ...[
        '/:locale(en|ar)/guest-tickets/:path*',
        '/:locale(en|ar)/registrations/confirmation',
        '/api/registrations/:path*',
      ].map((source) => ({
        source,
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      })),
    ];
  },
};
export default nextConfig;
