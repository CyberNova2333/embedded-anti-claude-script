// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Browser runtime guard + authentic Nginx-style 403 Forbidden page renderer.
// Note: build.mjs produces both the dual-mode bundle (with optional self-hosted IP probe)
// and the strict zero-network offline bundle (stripped of all network probe code).

import { evaluateAccess, matchClientAddress } from './core.mjs';

const DEFAULT_TIMEOUT_MS = 2500;
const MIN_TIMEOUT_MS = 200;
const MAX_TIMEOUT_MS = 10000;
const MAX_PROBE_BYTES = 4096;
const MAX_RESTORES_PER_WINDOW = 16;
const RESTORE_WINDOW_MS = 1000;

const GUARD_STATE = new WeakMap();

function isPlainConfigObject(value) {
  if (!value || typeof value !== 'object') return false;
  if (typeof value.nodeType === 'number') return false;
  return Object.prototype.toString.call(value) === '[object Object]';
}

function readStringProp(obj, key) {
  if (!obj) return null;
  const val = obj[key];
  return typeof val === 'string' && val.trim() !== '' ? val.trim() : null;
}

function readAsnProp(obj, key) {
  if (!obj) return null;
  const val = obj[key];
  if (typeof val === 'number') return val;
  if (typeof val === 'string' && val.trim() !== '') return val.trim();
  return null;
}

function isScriptElement(node) {
  if (!node || typeof node !== 'object') return false;
  if (typeof node.nodeType === 'number' && node.nodeType !== 1) return false;
  return tagOf(node) === 'SCRIPT' && typeof node.getAttribute === 'function';
}

function getOrCreateState(win, serverLabel) {
  let state = GUARD_STATE.get(win);
  if (!state) {
    state = {
      blocked: false,
      script: null,
      serverLabel,
      restoring: false,
      observer: null,
      windowStart: 0,
      restoreCount: 0,
      retryTimer: null,
      probed: false,
      domHooked: false,
      lateDomHooked: false,
    };
    GUARD_STATE.set(win, state);
  }
  return state;
}

function parseBool(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === '1' || v === 'true' || v === 'yes') return true;
    if (v === '0' || v === 'false' || v === 'no') return false;
  }
  return fallback;
}

function clampTimeout(value) {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return DEFAULT_TIMEOUT_MS;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return DEFAULT_TIMEOUT_MS;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_TIMEOUT_MS;
  return Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(n)));
}

function readMeta(doc, name) {
  try {
    const el = doc.querySelector(`meta[name="${name}"]`);
    const content = el && typeof el.getAttribute === 'function' ? el.getAttribute('content') : null;
    return typeof content === 'string' && content.trim() ? content.trim() : null;
  } catch {
    return null;
  }
}

export function sanitizeServerLabel(label) {
  if (typeof label !== 'string') return 'nginx';
  const cleaned = label.replace(/[\r\n\t\x00-\x1f\x7f]/g, '').trim().slice(0, 64);
  return cleaned || 'nginx';
}

/* __PROBE_START__ */
function resolveProbeUrl(raw, origin = '', requireOrigin = false) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  // Reject control chars and backslashes to block WHATWG URL authority confusion.
  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) return null;

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return null;
    const hasHttpOrigin =
      typeof origin === 'string' &&
      /^https?:\/\/[^/?#\s\\]+$/i.test(origin) &&
      !/[\x00-\x1f\x7f\\]/.test(origin);
    if (!hasHttpOrigin && requireOrigin) return null;
    const baseStr = hasHttpOrigin ? origin : 'https://same-origin.invalid';
    try {
      const baseUrl = new URL(baseStr);
      if (
        hasHttpOrigin &&
        (baseUrl.origin.toLowerCase() !== origin.toLowerCase() ||
          baseUrl.username ||
          baseUrl.password)
      ) {
        return null;
      }
      const resolved = new URL(trimmed, baseUrl);
      if (resolved.origin !== baseUrl.origin || resolved.username || resolved.password) {
        return null;
      }
      return hasHttpOrigin ? resolved.href : trimmed;
    } catch {
      return null;
    }
  }

  if (!/^https:\/\//i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) {
      return null;
    }
    return u.href;
  } catch {
    return null;
  }
}

export function isAllowedProbeUrl(raw, origin = '') {
  return resolveProbeUrl(raw, origin, origin !== '') !== null;
}
/* __PROBE_END__ */

function tagOf(node) {
  return node && typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
}

function getNodes(parent) {
  if (parent && parent.childNodes && typeof parent.childNodes.length === 'number') {
    return Array.from(parent.childNodes);
  }
  if (parent && parent.children && typeof parent.children.length === 'number') {
    return Array.from(parent.children);
  }
  return [];
}

function buildNginx403Nodes(doc, serverLabel) {
  const head = doc.createElement('head');
  const meta = doc.createElement('meta');
  meta.setAttribute('charset', 'utf-8');
  const title = doc.createElement('title');
  title.textContent = '403 Forbidden';
  head.appendChild(meta);
  head.appendChild(title);

  const body = doc.createElement('body');
  body.setAttribute('data-anti-claude-403', '1');

  const topCenter = doc.createElement('center');
  const heading = doc.createElement('h1');
  heading.textContent = '403 Forbidden';
  topCenter.appendChild(heading);

  const rule = doc.createElement('hr');

  const bottomCenter = doc.createElement('center');
  bottomCenter.textContent = serverLabel;

  body.appendChild(topCenter);
  body.appendChild(rule);
  body.appendChild(bottomCenter);

  return { head, body };
}

function replaceChildrenSafe(parent, nodes) {
  if (typeof parent.replaceChildren === 'function') {
    parent.replaceChildren(...nodes);
    return;
  }
  while (parent.firstChild) {
    parent.removeChild(parent.firstChild);
  }
  for (let i = 0; i < nodes.length; i++) {
    parent.appendChild(nodes[i]);
  }
}

function isIntact403(doc, serverLabel) {
  const root = doc.documentElement;
  if (!root || root.getAttribute('data-anti-claude-403') !== '1') return false;
  if (root.attributes) {
    const rootAttrs = Array.from(root.attributes);
    for (let i = 0; i < rootAttrs.length; i++) {
      const name = rootAttrs[i].name;
      if (name !== 'lang' && name !== 'data-anti-claude-403') return false;
    }
  }
  const rootNodes = getNodes(root);
  if (rootNodes.length !== 2) return false;
  const head = rootNodes[0];
  const body = rootNodes[1];
  if (tagOf(head) !== 'HEAD' || tagOf(body) !== 'BODY') return false;
  if (body.getAttribute('data-anti-claude-403') !== '1') return false;
  if (body.attributes && Array.from(body.attributes).length !== 1) return false;

  const headNodes = getNodes(head);
  if (headNodes.length !== 2) return false;
  if (tagOf(headNodes[0]) !== 'META' || tagOf(headNodes[1]) !== 'TITLE') return false;
  if (headNodes[1].textContent !== '403 Forbidden') return false;

  const bodyNodes = getNodes(body);
  if (bodyNodes.length !== 3) return false;
  if (
    tagOf(bodyNodes[0]) !== 'CENTER' ||
    tagOf(bodyNodes[1]) !== 'HR' ||
    tagOf(bodyNodes[2]) !== 'CENTER'
  ) {
    return false;
  }
  const topChildren = getNodes(bodyNodes[0]);
  if (topChildren.length !== 1 || tagOf(topChildren[0]) !== 'H1') return false;
  if (topChildren[0].textContent !== '403 Forbidden') return false;
  if (bodyNodes[2].textContent !== serverLabel) return false;
  return true;
}

/**
 * Replace the active document with an authentic Nginx-style 403 Forbidden page.
 * Uses pure DOM APIs with zero inline styles / <style> tags so it works under
 * the strictest Content-Security-Policy (including default-src 'none').
 */
export function renderNginx403(win = globalThis, options = {}) {
  const doc = win && win.document;
  if (!doc || !doc.documentElement) return false;

  const serverLabel = sanitizeServerLabel(options.serverLabel);
  try {
    win.__ANTI_CLAUDE_BLOCKED__ = true;
  } catch {
    // Ignore non-writable global
  }

  try {
    if (typeof win.stop === 'function') win.stop();
  } catch {
    // Ignore
  }

  const root = doc.documentElement;
  const state = getOrCreateState(win, serverLabel);
  state.blocked = true;
  state.serverLabel = serverLabel;
  // Explicit renderNginx403() invocation always resets the observer burst window.
  state.windowStart = 0;
  state.restoreCount = 0;
  if (state.retryTimer !== null) {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }

  const apply = () => {
    if (state.restoring) return;
    const now = Date.now();
    if (now - state.windowStart > RESTORE_WINDOW_MS) {
      state.windowStart = now;
      state.restoreCount = 0;
    }
    if (state.restoreCount >= MAX_RESTORES_PER_WINDOW) {
      if (state.retryTimer === null) {
        const delay = Math.max(10, RESTORE_WINDOW_MS - (now - state.windowStart) + 1);
        state.retryTimer = setTimeout(() => {
          state.retryTimer = null;
          if (!isIntact403(doc, state.serverLabel)) {
            apply();
          }
        }, delay);
      }
      return;
    }
    if (state.retryTimer !== null) {
      clearTimeout(state.retryTimer);
      state.retryTimer = null;
    }
    state.restoreCount++;
    state.restoring = true;
    try {
      const attrs = root.attributes ? Array.from(root.attributes) : [];
      for (let i = 0; i < attrs.length; i++) {
        const attrName = attrs[i].name;
        if (attrName !== 'lang') {
          try {
            root.removeAttribute(attrName);
          } catch {
            // Ignore
          }
        }
      }
      root.setAttribute('data-anti-claude-403', '1');
      const { head, body } = buildNginx403Nodes(doc, state.serverLabel);
      replaceChildrenSafe(root, [head, body]);
      try {
        doc.title = '403 Forbidden';
      } catch {
        // Ignore
      }
      if (state.observer && typeof state.observer.takeRecords === 'function') {
        try {
          state.observer.takeRecords();
        } catch {
          // Ignore
        }
      }
    } finally {
      state.restoring = false;
    }
  };

  apply();

  if (!state.observer && typeof win.MutationObserver === 'function') {
    try {
      const observer = new win.MutationObserver(() => {
        if (!state.restoring && !isIntact403(doc, state.serverLabel)) {
          apply();
        }
      });
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      });
      state.observer = observer;
    } catch {
      // Ignore
    }
  }

  if (!state.domHooked && doc.readyState === 'loading' && typeof doc.addEventListener === 'function') {
    state.domHooked = true;
    doc.addEventListener(
      'DOMContentLoaded',
      () => {
        if (!isIntact403(doc, state.serverLabel)) apply();
      },
      { once: true }
    );
  }

  return true;
}

export function readBrowserOptions(win = globalThis) {
  const doc = win && win.document;
  const existingState = win && typeof win === 'object' ? GUARD_STATE.get(win) : null;
  // Prefer the cached validated script element first so unrelated script tags
  // executing later cannot shadow the guard's configured data-* attributes.
  let script =
    existingState && isScriptElement(existingState.script) ? existingState.script : null;
  if (!script && doc && isScriptElement(doc.currentScript)) {
    script = doc.currentScript;
  }
  if (!script && doc && typeof doc.querySelector === 'function') {
    try {
      const candidate = doc.querySelector('script[data-anti-claude="1"]');
      if (isScriptElement(candidate)) script = candidate;
    } catch {
      script = null;
    }
  }
  if (script && win && typeof win === 'object') {
    const state = existingState || getOrCreateState(win, 'nginx');
    if (!state.script) state.script = script;
  }
  const attr = (name) => {
    if (!script) return null;
    const val = script.getAttribute(name);
    return typeof val === 'string' && val.trim() !== '' ? val.trim() : null;
  };
  const globalCfg =
    win && isPlainConfigObject(win.__ANTI_CLAUDE_CONFIG__) ? win.__ANTI_CLAUDE_CONFIG__ : null;
  const globalClient =
    win && isPlainConfigObject(win.__ANTI_CLAUDE_CLIENT__) ? win.__ANTI_CLAUDE_CLIENT__ : null;

  const ip =
    attr('data-client-ip') ||
    (doc ? readMeta(doc, 'anti-claude-client-ip') : null) ||
    readStringProp(globalClient, 'ip') ||
    readStringProp(globalCfg, 'clientIp') ||
    null;

  const asn =
    attr('data-client-asn') ||
    (doc ? readMeta(doc, 'anti-claude-client-asn') : null) ||
    readAsnProp(globalClient, 'asn') ||
    readAsnProp(globalCfg, 'clientAsn') ||
    null;

  const ipEndpoint =
    attr('data-ip-endpoint') ||
    (doc ? readMeta(doc, 'anti-claude-ip-endpoint') : null) ||
    readStringProp(globalCfg, 'ipEndpoint') ||
    null;

  const checkReferrer = parseBool(
    attr('data-check-referrer') ?? (globalCfg ? globalCfg.checkReferrer : undefined),
    false
  );

  const serverLabel = sanitizeServerLabel(
    attr('data-server-label') || readStringProp(globalCfg, 'serverLabel') || 'nginx'
  );

  const timeoutMs = clampTimeout(
    attr('data-timeout-ms') ?? (globalCfg ? globalCfg.timeoutMs : undefined)
  );

  return {
    ip,
    asn,
    ipEndpoint,
    checkReferrer,
    serverLabel,
    timeoutMs,
  };
}

export function runSyncGuard(win = globalThis, overrides = null) {
  const opts = overrides ? { ...readBrowserOptions(win), ...overrides } : readBrowserOptions(win);
  const nav = win && win.navigator ? win.navigator : {};
  const doc = win && win.document ? win.document : {};
  const verdict = evaluateAccess({
    userAgent: typeof nav.userAgent === 'string' ? nav.userAgent : '',
    brands:
      nav.userAgentData && Array.isArray(nav.userAgentData.brands)
        ? nav.userAgentData.brands
        : null,
    ip: opts.ip,
    asn: opts.asn,
    referrer: typeof doc.referrer === 'string' ? doc.referrer : '',
    checkReferrer: opts.checkReferrer,
  });

  if (verdict.blocked) {
    renderNginx403(win, { serverLabel: opts.serverLabel });
  }
  return { verdict, options: opts };
}

/* __PROBE_START__ */
async function readBoundedResponseText(res, maxBytes) {
  if (res.headers && typeof res.headers.get === 'function') {
    const cl = res.headers.get('content-length');
    if (cl !== null && Number(cl) > maxBytes) {
      return null;
    }
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const step = await reader.read();
        if (!step || step.done) break;
        const val = step.value;
        const chunkLen = val && typeof val.byteLength === 'number' ? val.byteLength : 0;
        total += chunkLen;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // Ignore
          }
          return null;
        }
        if (chunkLen > 0) chunks.push(val);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      merged.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return new TextDecoder('utf-8').decode(merged);
  }
  const text = await res.text();
  if (typeof text !== 'string' || text.length === 0 || text.length > maxBytes) {
    return null;
  }
  return text;
}

export async function runAsyncIpProbe(win = globalThis, opts = null) {
  let timer = null;
  try {
    const existingState = win && typeof win === 'object' ? GUARD_STATE.get(win) : null;
    if (existingState && existingState.blocked) {
      return { blocked: true, reason: 'already-blocked', matched: null };
    }
    const resolved = opts || readBrowserOptions(win);
    const endpoint = resolved.ipEndpoint;
    if (!endpoint || typeof win.fetch !== 'function') {
      return { blocked: false, reason: null, matched: null };
    }
    const origin =
      win.location && typeof win.location.origin === 'string' ? win.location.origin : '';
    const safeUrl = resolveProbeUrl(endpoint, origin, true);
    if (!safeUrl) {
      return { blocked: false, reason: null, matched: null };
    }

    let controller = null;
    if (typeof win.AbortController === 'function') {
      controller = new win.AbortController();
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // Ignore
        }
      }, clampTimeout(resolved.timeoutMs));
    }

    const res = await win.fetch(safeUrl, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller ? controller.signal : undefined,
    });
    if (!res || !res.ok) {
      return { blocked: false, reason: null, matched: null };
    }
    const text = await readBoundedResponseText(res, MAX_PROBE_BYTES);
    if (!text) {
      return { blocked: false, reason: null, matched: null };
    }
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { blocked: false, reason: null, matched: null };
    }
    const verdict = matchClientAddress({
      ip: typeof data.ip === 'string' ? data.ip : null,
      asn: typeof data.asn === 'number' || typeof data.asn === 'string' ? data.asn : null,
    });
    if (verdict.blocked) {
      renderNginx403(win, { serverLabel: resolved.serverLabel });
    }
    return verdict;
  } catch {
    return { blocked: false, reason: null, matched: null };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
/* __PROBE_END__ */

export function bootstrapGuard(win = globalThis, overrides = null) {
  const { verdict, options } = runSyncGuard(win, overrides);
  if (!win || typeof win !== 'object') {
    return verdict;
  }
  const state = getOrCreateState(win, options.serverLabel);

  /* __PROBE_START__ */
  const triggerProbe = (opts) => {
    if (state.probed || !opts.ipEndpoint) return;
    state.probed = true;
    Promise.resolve(runAsyncIpProbe(win, opts)).catch(() => {});
  };
  if (!verdict.blocked && options.ipEndpoint) {
    triggerProbe(options);
  }
  /* __PROBE_END__ */

  const doc = win && win.document;
  if (
    !state.lateDomHooked &&
    !verdict.blocked &&
    doc &&
    doc.readyState === 'loading' &&
    typeof doc.addEventListener === 'function'
  ) {
    state.lateDomHooked = true;
    doc.addEventListener(
      'DOMContentLoaded',
      () => {
        if (state.blocked) return;
        const late = runSyncGuard(win, overrides);
        /* __PROBE_START__ */
        if (!late.verdict.blocked && late.options.ipEndpoint) {
          triggerProbe(late.options);
        }
        /* __PROBE_END__ */
      },
      { once: true }
    );
  }

  return verdict;
}
