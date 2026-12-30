// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Self-hosted Cloudflare Worker IP / ASN probe for embedded-anti-claude-script.
// Returns caller's own { ip, asn } with strict Origin allowlist so static sites
// (e.g. GitHub Pages) can evaluate Anthropic IP/ASN ranges locally in JS without
// leaking visitor IPs to third-party services.

const DEFAULT_ALLOWED_EXACT = new Set([
  'https://cbnv.me',
  'https://cbnv.top',
  'https://smtp.magia-backend.top',
]);

const DEFAULT_ALLOWED_SUBDOMAIN_RE =
  /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:cbnv\.me|cbnv\.top)$/;

const ROBOTS_TXT = [
  'User-agent: ClaudeBot',
  'Disallow: /',
  '',
  'User-agent: Claude-SearchBot',
  'Disallow: /',
  '',
  'User-agent: Claude-User',
  'Disallow: /',
  '',
  'User-agent: Claude-Web',
  'Disallow: /',
  '',
  'User-agent: anthropic-ai',
  'Disallow: /',
  '',
  'User-agent: *',
  'Disallow: /',
  '',
].join('\n');

function canonicalHttpsOrigin(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 256) return null;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  return parsed.origin.toLowerCase();
}

export function isAllowedOrigin(origin, env = null) {
  if (typeof origin !== 'string' || origin.length === 0 || origin.length > 256) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.origin !== origin || parsed.username || parsed.password) {
    return false;
  }

  const lower = parsed.origin.toLowerCase();

  if (env && typeof env.ALLOWED_ORIGINS === 'string' && env.ALLOWED_ORIGINS.trim()) {
    const entries = env.ALLOWED_ORIGINS.split(',');
    for (let i = 0; i < entries.length; i++) {
      const normalized = canonicalHttpsOrigin(entries[i]);
      if (normalized && normalized === lower) return true;
    }
  }

  return DEFAULT_ALLOWED_EXACT.has(lower) || DEFAULT_ALLOWED_SUBDOMAIN_RE.test(lower);
}

function baseHeaders(corsOrigin = null) {
  const headers = {
    'Cache-Control': 'no-store, max-age=0',
    'CDN-Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    Vary: 'Origin',
  };
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (url.pathname === '/robots.txt') {
      if (method !== 'GET' && method !== 'HEAD') {
        return new Response('Method Not Allowed\n', {
          status: 405,
          headers: {
            ...baseHeaders(),
            Allow: 'GET, HEAD',
            'Content-Type': 'text/plain; charset=utf-8',
          },
        });
      }
      return new Response(method === 'HEAD' ? null : ROBOTS_TXT, {
        status: 200,
        headers: {
          ...baseHeaders(),
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }

    if (url.pathname !== '/check') {
      return new Response('Not Found\n', {
        status: 404,
        headers: { ...baseHeaders(), 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    const origin = request.headers.get('Origin');
    if (origin === null || !isAllowedOrigin(origin, env)) {
      return new Response(
        JSON.stringify({ error: origin === null ? 'origin_required' : 'origin_not_allowed' }),
        {
          status: 403,
          headers: { ...baseHeaders(), 'Content-Type': 'application/json; charset=utf-8' },
        }
      );
    }

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: baseHeaders(origin),
      });
    }

    if (method !== 'GET') {
      return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
        status: 405,
        headers: {
          ...baseHeaders(origin),
          Allow: 'GET, OPTIONS',
          'Content-Type': 'application/json; charset=utf-8',
        },
      });
    }

    const ip = request.headers.get('CF-Connecting-IP') || null;
    const rawAsn = request.cf && typeof request.cf.asn === 'number' ? request.cf.asn : null;

    return new Response(
      JSON.stringify({
        ip,
        asn: rawAsn,
      }),
      {
        status: 200,
        headers: {
          ...baseHeaders(origin),
          'Content-Type': 'application/json; charset=utf-8',
        },
      }
    );
  },
};
