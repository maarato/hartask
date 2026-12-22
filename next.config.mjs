import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/**
 * What a Hartask page may load, and who may frame it.
 *
 * The board is read and drawn from text that people and agents write — task
 * descriptions, documents with Mermaid diagrams, a chat model's answers — and
 * Mermaid fetches an image node's URL while it draws, whatever its security
 * level. So the browser is told the page loads images and makes requests to
 * itself only: text on the board can no longer make the browser send the board
 * anywhere. Framing is refused, so no other site can put an Aprobar button
 * under someone's cursor.
 *
 * Scripts and styles stay 'unsafe-inline': Next writes its own inline scripts.
 * A per-request nonce would let script-src drop it — middleware.ts already runs
 * on every page and the pages are dynamic, so what remains is moving this
 * policy into the middleware and passing the nonce through. Until then this
 * policy does not stop an injected inline script; what it stops is loading and
 * sending to anywhere else. Development adds what React refresh and the HMR
 * socket need, and nothing in production.
 */
export function securityHeaders(phase) {
  const development = phase === PHASE_DEVELOPMENT_SERVER;
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${development ? ' ws: wss:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ');

  return [
    { key: 'Content-Security-Policy', value: policy },
    // For browsers older than frame-ancestors.
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'same-origin' }
  ];
}

/** @type {(phase: string) => import('next').NextConfig} */
export default function nextConfig(phase) {
  return {
    // better-sqlite3 is a native addon: it must be required at runtime by Node,
    // not traced and bundled by the server compiler.
    serverExternalPackages: ['better-sqlite3'],
    experimental: {
      // Micho Store: a supply photo goes up as the phone took it, up to 25 MB.
      // With a middleware in front, Next keeps only the first 10 MB of a body
      // and hands the route the rest cut off, without failing.
      middlewareClientMaxBodySize: 30 * 1024 * 1024
    },
    async headers() {
      return [
        { source: '/:path*', headers: securityHeaders(phase) },
        // Micho Store: a product file opens in the browser as it is, and an SVG
        // is a document that can carry script. The route cannot say so itself:
        // Next drops a header a route sets when this list already set it, and
        // the policy above allows inline scripts. The last match wins.
        {
          source: '/api/micho/archivo',
          headers: [
            {
              key: 'Content-Security-Policy',
              value: "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'"
            }
          ]
        }
      ];
    }
  };
}
