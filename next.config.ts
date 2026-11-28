import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  async redirects() {
    return [
      { source: '/monitoraggio/costi-sistema', destination: '/monitoraggio/configurazione/costi-sistema', permanent: true },
      { source: '/monitoraggio/parametri', destination: '/monitoraggio/configurazione/parametri', permanent: true }
    ];
  },
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' }
      ]
    }];
  }
};
export default config;
