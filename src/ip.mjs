// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Zero-dependency, ReDoS-safe IPv4 / IPv6 & CIDR matcher (no BigInt required).

import { BLOCKED_IPV4_CIDRS, BLOCKED_IPV6_CIDRS } from './policy.mjs';

const MAX_IP_INPUT_LEN = 128;

function parsePort(portStr) {
  if (typeof portStr !== 'string' || !/^(?:0|[1-9][0-9]{0,4})$/.test(portStr)) return false;
  const num = Number(portStr);
  return num >= 0 && num <= 65535;
}

/**
 * Strip optional surrounding whitespace, bracketed IPv6, and optional :port.
 * Returns normalized bare IP string or null if syntax is invalid.
 */
export function normalizeIpInput(raw) {
  if (typeof raw !== 'string') return null;
  if (raw.length === 0 || raw.length > MAX_IP_INPUT_LEN) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_IP_INPUT_LEN) return null;
  // Reject control chars, internal spaces, zone IDs, or unexpected symbols.
  if (!/^[0-9a-fA-F:.[\]]+$/.test(trimmed)) return null;

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx <= 1) return null;
    const host = trimmed.slice(1, closeIdx);
    const rest = trimmed.slice(closeIdx + 1);
    if (rest.length > 0) {
      if (!rest.startsWith(':') || !parsePort(rest.slice(1))) return null;
    }
    // Bracketed literal must contain ':' (IPv6).
    if (!host.includes(':') || host.includes('[') || host.includes(']')) {
      return null;
    }
    return host;
  }

  if (trimmed.includes('[') || trimmed.includes(']')) return null;

  const firstColon = trimmed.indexOf(':');
  if (firstColon !== -1 && trimmed.indexOf(':', firstColon + 1) === -1) {
    // Exactly one colon -> IPv4:port
    const host = trimmed.slice(0, firstColon);
    const port = trimmed.slice(firstColon + 1);
    if (!parsePort(port)) return null;
    return host;
  }

  return trimmed;
}

/**
 * Parse strict dotted-quad IPv4 (no leading zeros) into uint32, or null.
 */
export function parseIpv4(input) {
  if (typeof input !== 'string' || input.length === 0 || input.length > MAX_IP_INPUT_LEN) {
    return null;
  }
  const parts = input.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (let i = 0; i < 4; i++) {
    const p = parts[i];
    if (!/^(?:0|[1-9][0-9]{0,2})$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

/**
 * Parse strict IPv6 into 4 x uint32 words [w0, w1, w2, w3], or null.
 * Supports :: zero compression and trailing dotted-quad IPv4.
 */
export function parseIpv6(input) {
  if (typeof input !== 'string' || input.length === 0 || input.length > MAX_IP_INPUT_LEN) {
    return null;
  }
  if (!input.includes(':')) return null;

  // Reject ::: or more than one ::
  if (input.includes(':::')) return null;
  const dblIdx = input.indexOf('::');
  if (dblIdx !== -1 && input.indexOf('::', dblIdx + 2) !== -1) return null;

  const parseGroups = (segment) => {
    if (segment === '') return [];
    const tokens = segment.split(':');
    if (tokens.length > 8) return null;
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        // Dotted-quad IPv4 only allowed in the final token of the whole address.
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4(tok);
        if (v4 === null) return null;
        out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  let groups;
  if (dblIdx !== -1) {
    const leftStr = input.slice(0, dblIdx);
    const rightStr = input.slice(dblIdx + 2);
    // Embedded IPv4 cannot appear before ::
    if (leftStr.includes('.')) return null;
    const left = parseGroups(leftStr);
    const right = parseGroups(rightStr);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left];
    for (let i = 0; i < missing; i++) groups.push(0);
    groups.push(...right);
  } else {
    groups = parseGroups(input);
    if (!groups || groups.length !== 8) return null;
  }

  return [
    ((groups[0] << 16) | groups[1]) >>> 0,
    ((groups[2] << 16) | groups[3]) >>> 0,
    ((groups[4] << 16) | groups[5]) >>> 0,
    ((groups[6] << 16) | groups[7]) >>> 0,
  ];
}

/**
 * Parse an IPv4 or IPv6 address (with optional brackets/port).
 * IPv4-mapped IPv6 addresses (::ffff:0:0/96) retain both normalized IPv4 (family 4)
 * and original 128-bit IPv6 words (v6Words) so both IPv4 CIDRs and IPv6 CIDRs match.
 */
export function parseIp(raw) {
  const normalized = normalizeIpInput(raw);
  if (normalized === null) return null;

  if (!normalized.includes(':')) {
    const v4 = parseIpv4(normalized);
    return v4 === null ? null : { family: 4, v4 };
  }

  const words = parseIpv6(normalized);
  if (words === null) return null;

  // Preserve both IPv4 projection and full IPv6 words for ::ffff:0:0/96.
  if (words[0] === 0 && words[1] === 0 && words[2] === 0x0000ffff) {
    return { family: 4, v4: words[3], v6Words: words };
  }

  return { family: 6, words };
}

function mask32(bits) {
  if (bits <= 0) return 0;
  if (bits >= 32) return 0xffffffff;
  return (0xffffffff << (32 - bits)) >>> 0;
}

export function compileCidr(cidr) {
  if (typeof cidr !== 'string' || cidr.length === 0 || cidr.length > MAX_IP_INPUT_LEN) {
    throw new Error('CIDR must be a bounded non-empty string');
  }
  const slash = cidr.indexOf('/');
  if (slash <= 0 || cidr.indexOf('/', slash + 1) !== -1) {
    throw new Error(`Invalid CIDR: ${cidr}`);
  }
  const addrStr = cidr.slice(0, slash);
  const prefixStr = cidr.slice(slash + 1);
  if (!/^(?:0|[1-9][0-9]{0,2})$/.test(prefixStr)) {
    throw new Error(`Invalid CIDR prefix: ${cidr}`);
  }
  const prefix = Number(prefixStr);

  if (!addrStr.includes(':')) {
    const v4 = parseIpv4(addrStr);
    if (v4 === null || prefix > 32) throw new Error(`Invalid IPv4 CIDR: ${cidr}`);
    const mask = mask32(prefix);
    return Object.freeze({ family: 4, net: (v4 & mask) >>> 0, mask, cidr });
  }

  const words = parseIpv6(addrStr);
  if (words === null || prefix > 128) throw new Error(`Invalid IPv6 CIDR: ${cidr}`);
  const masks = [
    mask32(prefix),
    mask32(prefix - 32),
    mask32(prefix - 64),
    mask32(prefix - 96),
  ];
  const net = [
    (words[0] & masks[0]) >>> 0,
    (words[1] & masks[1]) >>> 0,
    (words[2] & masks[2]) >>> 0,
    (words[3] & masks[3]) >>> 0,
  ];
  return Object.freeze({ family: 6, net, masks, cidr });
}

export function matchCompiledCidr(parsedIp, compiled) {
  if (!parsedIp || !compiled || typeof compiled !== 'object') return false;
  if (compiled.family === 4) {
    if (parsedIp.family !== 4 || typeof parsedIp.v4 !== 'number') return false;
    return ((parsedIp.v4 & compiled.mask) >>> 0) === compiled.net;
  }
  if (compiled.family === 6) {
    const w = parsedIp.family === 6 ? parsedIp.words : parsedIp.v6Words;
    if (!Array.isArray(w) || w.length !== 4) return false;
    const n = compiled.net;
    const m = compiled.masks;
    if (!Array.isArray(n) || !Array.isArray(m)) return false;
    return (
      ((w[0] & m[0]) >>> 0) === n[0] &&
      ((w[1] & m[1]) >>> 0) === n[1] &&
      ((w[2] & m[2]) >>> 0) === n[2] &&
      ((w[3] & m[3]) >>> 0) === n[3]
    );
  }
  return false;
}

const COMPILED_DEFAULT_V4 = Object.freeze(BLOCKED_IPV4_CIDRS.map(compileCidr));
const COMPILED_DEFAULT_V6 = Object.freeze(BLOCKED_IPV6_CIDRS.map(compileCidr));

export function matchAnthropicIp(rawIp, extraCidrs = null) {
  const parsed = parseIp(rawIp);
  if (!parsed) return null;

  if (parsed.family === 4) {
    for (let i = 0; i < COMPILED_DEFAULT_V4.length; i++) {
      if (matchCompiledCidr(parsed, COMPILED_DEFAULT_V4[i])) {
        return COMPILED_DEFAULT_V4[i].cidr;
      }
    }
  }
  if (parsed.family === 6 || Array.isArray(parsed.v6Words)) {
    for (let i = 0; i < COMPILED_DEFAULT_V6.length; i++) {
      if (matchCompiledCidr(parsed, COMPILED_DEFAULT_V6[i])) {
        return COMPILED_DEFAULT_V6[i].cidr;
      }
    }
  }

  if (Array.isArray(extraCidrs) && extraCidrs.length > 0) {
    for (let i = 0; i < extraCidrs.length; i++) {
      const entry = extraCidrs[i];
      if (!entry) continue;
      const compiled = typeof entry === 'string' ? compileCidr(entry) : entry;
      if (matchCompiledCidr(parsed, compiled)) {
        return typeof compiled.cidr === 'string' ? compiled.cidr : String(entry);
      }
    }
  }
  return null;
}

export function isAnthropicIp(rawIp, extraCidrs = null) {
  return matchAnthropicIp(rawIp, extraCidrs) !== null;
}
