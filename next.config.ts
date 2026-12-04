import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV === 'development';

/**
 * Report-only: observe violations before enforcing. Next injects inline
 * scripts, so 'unsafe-inline' is needed until nonces are in place.
 */
const cspReportOnly = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://cal.com https://app.cal.com${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline' https://cal.com https://app.cal.com",
  "img-src 'self' blob: data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://cal.com https://app.cal.com https://api.cal.com",
  'frame-src https://cal.com https://app.cal.com',
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'Content-Security-Policy-Report-Only', value: cspReportOnly },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },

  // The new landing page is the front door; the previous home page stays at /legacy.
  async rewrites() {
    return {
      beforeFiles: [{ source: '/', destination: '/insignar' }],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
