// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Core Anthropic / Claude detection engine (shared across browser, Node, and Workers).

import {
  BLOCKED_ASNS,
  BLOCKED_REFERRER_HOSTS,
  BLOCKED_USER_AGENTS,
} from './policy.mjs';
import { matchAnthropicIp } from './ip.mjs';

const MAX_UA_LEN = 2048;
const MAX_BRANDS = 32;
const MAX_REFERRER_LEN = 2048;

const LOWER_UA_TOKENS = Object.freeze(
  BLOCKED_USER_AGENTS.map((token) => token.toLowerCase())
);
const BLOCKED_ASN_SET = new Set(BLOCKED_ASNS);

export function normalizeAsn(raw) {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw <= 0 || raw > 4294967295) return null;
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.length > 16) return null;
    const m = /^(?:AS)?([1-9][0-9]{0,9})$/i.exec(trimmed);
    if (!m) return null;
    const num = Number(m[1]);
    if (!Number.isInteger(num) || num <= 0 || num > 4294967295) return null;
    return num;
  }
  return null;
}

export function isAnthropicAsn(raw) {
  const asn = normalizeAsn(raw);
  return asn !== null && BLOCKED_ASN_SET.has(asn);
}

export function matchUserAgent(userAgent, brands = null) {
  if (typeof userAgent === 'string' && userAgent.length > 0) {
    const sample =
      userAgent.length > MAX_UA_LEN ? userAgent.slice(0, MAX_UA_LEN) : userAgent;
    const lower = sample.toLowerCase();
    for (let i = 0; i < LOWER_UA_TOKENS.length; i++) {
      if (lower.includes(LOWER_UA_TOKENS[i])) {
        return {
          blocked: true,
          reason: 'user-agent',
          matched: BLOCKED_USER_AGENTS[i],
        };
      }
    }
  }

  if (Array.isArray(brands)) {
    const limit = Math.min(brands.length, MAX_BRANDS);
    for (let b = 0; b < limit; b++) {
      const entry = brands[b];
      const text =
        typeof entry === 'string'
          ? entry
          : entry && typeof entry.brand === 'string'
            ? entry.brand
            : '';
      if (!text) continue;
      const lower = text.slice(0, 256).toLowerCase();
      for (let i = 0; i < LOWER_UA_TOKENS.length; i++) {
        if (lower.includes(LOWER_UA_TOKENS[i])) {
          return {
            blocked: true,
            reason: 'user-agent-brand',
            matched: BLOCKED_USER_AGENTS[i],
          };
        }
      }
    }
  }

  return { blocked: false, reason: null, matched: null };
}

export function matchClientAddress({ ip = null, asn = null, extraCidrs = null } = {}) {
  if (ip !== null && ip !== undefined && ip !== '') {
    const cidr = matchAnthropicIp(String(ip), extraCidrs);
    if (cidr !== null) {
      return { blocked: true, reason: 'ip', matched: cidr };
    }
  }
  if (asn !== null && asn !== undefined && asn !== '') {
    const normalized = normalizeAsn(asn);
    if (normalized !== null && BLOCKED_ASN_SET.has(normalized)) {
      return { blocked: true, reason: 'asn', matched: `AS${normalized}` };
    }
  }
  return { blocked: false, reason: null, matched: null };
}

export function matchReferrer(referrer) {
  if (typeof referrer !== 'string' || referrer.length === 0) {
    return { blocked: false, reason: null, matched: null };
  }
  // Truncate oversized query/path strings instead of bypassing hostname inspection.
  const sample =
    referrer.length > MAX_REFERRER_LEN ? referrer.slice(0, MAX_REFERRER_LEN) : referrer;
  let host;
  try {
    const u = new URL(sample);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return { blocked: false, reason: null, matched: null };
    }
    host = u.hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return { blocked: false, reason: null, matched: null };
  }

  if (!host) {
    return { blocked: false, reason: null, matched: null };
  }

  for (let i = 0; i < BLOCKED_REFERRER_HOSTS.length; i++) {
    const target = BLOCKED_REFERRER_HOSTS[i];
    if (host === target || host.endsWith('.' + target)) {
      return { blocked: true, reason: 'referrer', matched: target };
    }
  }
  return { blocked: false, reason: null, matched: null };
}

export function evaluateAccess({
  userAgent = '',
  brands = null,
  ip = null,
  asn = null,
  referrer = '',
  checkReferrer = false,
  extraCidrs = null,
} = {}) {
  const uaVerdict = matchUserAgent(userAgent, brands);
  if (uaVerdict.blocked) return uaVerdict;

  const addrVerdict = matchClientAddress({ ip, asn, extraCidrs });
  if (addrVerdict.blocked) return addrVerdict;

  if (checkReferrer) {
    const refVerdict = matchReferrer(referrer);
    if (refVerdict.blocked) return refVerdict;
  }

  return { blocked: false, reason: null, matched: null };
}
