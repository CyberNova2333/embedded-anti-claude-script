// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  BLOCKED_CIDRS,
  BLOCKED_USER_AGENTS,
  CLAUDE_MD_END_MARKER,
  CLAUDE_MD_START_MARKER,
} from '../src/policy.mjs';
import {
  compileCidr,
  isAnthropicIp,
  matchAnthropicIp,
  matchCompiledCidr,
  normalizeIpInput,
  parseIp,
  parseIpv4,
  parseIpv6,
} from '../src/ip.mjs';
import {
  evaluateAccess,
  isAnthropicAsn,
  matchClientAddress,
  matchReferrer,
  matchUserAgent,
  normalizeAsn,
} from '../src/core.mjs';
import {
  bootstrapGuard,
  isAllowedProbeUrl,
  readBrowserOptions,
  renderNginx403,
  runAsyncIpProbe,
  runSyncGuard,
} from '../src/browser.mjs';
import {
  HTML_INJECT_END,
  HTML_INJECT_START,
  buildScriptTag,
  injectIntoHtml,
  syncClaudeMd,
} from '../src/inject.mjs';
import { stripCommentsAndBlankLines } from '../scripts/build.mjs';
import { parseFlags } from '../bin/anti-claude.mjs';
import worker, { isAllowedOrigin } from '../worker/index.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

// Minimal DOM harness supporting HTML & XHTML tag casing, text nodes, attributes, and MutationObserver.
function createMockWindow({
  userAgent = 'Mozilla/5.0',
  brands = null,
  referrer = '',
  metas = {},
  scriptAttrs = {},
  currentScriptPresent = true,
  xhtml = false,
  globalClient = null,
  globalConfig = null,
  fetchImpl = null,
} = {}) {
  const listeners = new Map();
  let observerCallback = null;
  let pendingRecords = [];

  class MockTextNode {
    constructor(text) {
      this.nodeType = 3;
      this.textContent = String(text);
    }
    toHtml() {
      return this.textContent;
    }
  }

  class MockElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = xhtml ? tagName.toLowerCase() : tagName.toUpperCase();
      this.attrs = new Map();
      this.childNodes = [];
      this._text = '';
      this.parentNode = null;
    }
    get children() {
      return this.childNodes.filter((n) => n.nodeType === 1);
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
    get attributes() {
      return Array.from(this.attrs.entries()).map(([name, value]) => ({ name, value }));
    }
    setAttribute(name, value) {
      this.attrs.set(String(name), String(value));
      this._notify();
    }
    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }
    removeAttribute(name) {
      this.attrs.delete(name);
      this._notify();
    }
    _notify() {
      if (observerCallback) {
        pendingRecords.push({ type: 'mutation' });
        observerCallback(pendingRecords);
      }
    }
    appendChild(child) {
      child.parentNode = this;
      this.childNodes.push(child);
      this._notify();
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      this._notify();
      return child;
    }
    replaceChildren(...nodes) {
      this.childNodes = [];
      for (const n of nodes) {
        n.parentNode = this;
        this.childNodes.push(n);
      }
      this._notify();
    }
    set textContent(v) {
      this._text = String(v);
      this.childNodes = [];
      this._notify();
    }
    get textContent() {
      if (this.childNodes.length === 0) return this._text;
      return this.childNodes.map((c) => c.textContent).join('');
    }
    toHtml() {
      const tag = this.tagName.toLowerCase();
      const attrStr = Array.from(this.attrs.entries())
        .map(([k, v]) => ` ${k}="${v}"`)
        .join('');
      if (tag === 'meta' || tag === 'hr') return `<${tag}${attrStr}>`;
      const inner =
        this.childNodes.length > 0
          ? this.childNodes.map((c) => c.toHtml()).join('')
          : this._text;
      return `<${tag}${attrStr}>${inner}</${tag}>`;
    }
  }

  const root = new MockElement('html');
  root.setAttribute('lang', 'zh-CN');
  root.setAttribute('class', 'dark');
  const origHead = new MockElement('head');
  const origStyle = new MockElement('style');
  origStyle.textContent = 'body { background: #111; }';
  origHead.appendChild(origStyle);
  const origBody = new MockElement('body');
  const appDiv = new MockElement('div');
  appDiv.textContent = 'Secret App Content';
  origBody.appendChild(appDiv);
  root.replaceChildren(origHead, origBody);

  const scriptEl = {
    nodeType: 1,
    tagName: xhtml ? 'script' : 'SCRIPT',
    getAttribute(name) {
      return Object.hasOwn(scriptAttrs, name) ? scriptAttrs[name] : null;
    },
  };

  let stopped = false;

  const doc = {
    documentElement: root,
    currentScript: currentScriptPresent ? scriptEl : null,
    referrer,
    title: 'Original Site',
    readyState: 'loading',
    createElement: (tag) => new MockElement(tag),
    createTextNode: (t) => new MockTextNode(t),
    querySelector(sel) {
      if (sel === 'script[data-anti-claude="1"]') return scriptEl;
      const m = /^meta\[name="([^"]+)"\]$/.exec(sel);
      if (m && Object.hasOwn(metas, m[1])) {
        return { getAttribute: (a) => (a === 'content' ? metas[m[1]] : null) };
      }
      return null;
    },
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
  };

  let observeOpts = null;
  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
    }
    observe(_target, opts) {
      observeOpts = opts;
      observerCallback = this._cb;
    }
    takeRecords() {
      const out = pendingRecords;
      pendingRecords = [];
      return out;
    }
    disconnect() {
      observerCallback = null;
    }
  }

  const win = {
    document: doc,
    navigator: {
      userAgent,
      userAgentData: brands ? { brands } : undefined,
    },
    location: { origin: 'https://cbnv.me' },
    stop() {
      stopped = true;
    },
    MutationObserver: MockMutationObserver,
    AbortController,
    fetch: fetchImpl || undefined,
    __ANTI_CLAUDE_CLIENT__: globalClient,
    __ANTI_CLAUDE_CONFIG__: globalConfig,
    _meta: {
      metas,
      wasStopped: () => stopped,
      getObserveOpts: () => observeOpts,
      emitDomLoaded: () => {
        doc.readyState = 'interactive';
        for (const fn of listeners.get('DOMContentLoaded') || []) fn();
      },
    },
  };
  return win;
}

test('UA matching covers all 5 official Anthropic/Claude tokens case-insensitively and avoids SDK false positives', () => {
  for (const token of BLOCKED_USER_AGENTS) {
    assert.equal(matchUserAgent(`Mozilla/5.0 (compatible; ${token}/1.0)`).blocked, true);
    assert.equal(matchUserAgent(token.toUpperCase()).blocked, true);
    assert.equal(matchUserAgent(token.toLowerCase()).blocked, true);
  }
  assert.equal(
    matchUserAgent('Mozilla/5.0', [{ brand: 'Chromium' }, { brand: 'Claude-User' }]).blocked,
    true
  );
  assert.equal(matchUserAgent('Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0').blocked, false);
  assert.equal(matchUserAgent('Anthropic/JS 0.32.1').blocked, false);
  assert.equal(matchUserAgent('claude-cli/1.0').blocked, false);
  assert.equal(matchUserAgent('a'.repeat(50000)).blocked, false);
});

test('IP/CIDR matching covers all 18 official CIDRs, IPv4-mapped IPv6 CIDRs, bounds, and null-safe extraCidrs', () => {
  assert.equal(BLOCKED_CIDRS.length, 18);

  const blockedSamples = [
    '160.79.104.0',
    '160.79.104.1',
    '160.79.111.255',
    '160.79.104.42:443',
    '153.61.208.1',
    '153.61.223.254',
    '153.61.224.0',
    '153.61.227.255',
    '216.73.216.1',
    '216.73.219.254',
    '34.152.124.140',
    '34.153.21.190',
    '34.162.27.34',
    '34.162.86.102',
    '34.162.90.102',
    '34.162.111.78',
    '34.162.153.71',
    '34.162.191.81',
    '34.162.230.222',
    '34.162.244.71',
    '34.186.252.4',
    '136.79.143.251',
    '136.83.20.215',
    '::ffff:160.79.104.10',
    '[::ffff:160.79.104.10]:8443',
    '::ffff:a04f:680a',
    '0:0:0:0:0:ffff:34.186.252.4',
    '2607:6bc0::1',
    '2607:6bc0:0000:ffff:ffff:ffff:ffff:ffff',
    '[2607:6bc0::abcd]:443',
  ];
  for (const ip of blockedSamples) {
    assert.equal(isAnthropicIp(ip), true, `Expected blocked: ${ip}`);
  }

  // IPv4-mapped IPv6 must match BOTH IPv4 CIDRs AND IPv6 CIDRs (::ffff:.../120, ::/0)
  const mappedParsed = parseIp('::ffff:192.0.2.5');
  assert.equal(matchCompiledCidr(mappedParsed, compileCidr('192.0.2.0/24')), true);
  assert.equal(matchCompiledCidr(mappedParsed, compileCidr('::ffff:192.0.2.0/120')), true);
  assert.equal(matchCompiledCidr(mappedParsed, compileCidr('::/0')), true);
  assert.equal(matchCompiledCidr(parseIp('192.0.2.5'), compileCidr('::/0')), false);

  // Null/invalid entries in extraCidrs do not throw
  assert.equal(matchAnthropicIp('1.1.1.1', [null, undefined, {}]), null);
  assert.equal(matchAnthropicIp('::ffff:192.0.2.5', ['::ffff:192.0.2.0/120']), '::ffff:192.0.2.0/120');

  // Public parsers enforce length/type bounds
  assert.equal(parseIpv4(null), null);
  assert.equal(parseIpv4('1.'.repeat(200)), null);
  assert.equal(parseIpv6(null), null);
  assert.equal(parseIpv6(':'.repeat(500)), null);
  assert.throws(() => compileCidr('1.'.repeat(200) + '/24'));

  const allowedSamples = [
    '160.79.103.255',
    '160.79.112.0',
    '153.61.207.255',
    '153.61.228.0',
    '216.73.215.255',
    '216.73.220.0',
    '34.152.124.141',
    '136.83.20.214',
    '2607:6bbf:ffff::1',
    '2607:6bc1::1',
    '1.1.1.1',
    '8.8.8.8',
    '2606:4700:4700::1111',
  ];
  for (const ip of allowedSamples) {
    assert.equal(isAnthropicIp(ip), false, `Expected allowed: ${ip}`);
  }

  assert.equal(normalizeIpInput('  [2607:6bc0::1]:443  '), '2607:6bc0::1');
  assert.equal(matchAnthropicIp('160.79.105.9'), '160.79.104.0/21');
});

test('ASN and opt-in referrer matching handle FQDN trailing dots and oversized URLs', () => {
  assert.equal(normalizeAsn(399358), 399358);
  assert.equal(normalizeAsn('AS399358'), 399358);
  assert.equal(isAnthropicAsn(399358), true);
  assert.equal(isAnthropicAsn(13335), false);

  assert.equal(matchClientAddress({ asn: 'AS399358' }).blocked, true);
  assert.equal(matchReferrer('https://claude.ai/chat/123').blocked, true);
  assert.equal(matchReferrer('https://claude.ai./chat/123').blocked, true);
  assert.equal(matchReferrer('https://docs.anthropic.com./en').blocked, true);
  assert.equal(matchReferrer('https://claude.ai/chat?' + 'a'.repeat(3000)).blocked, true);
  assert.equal(matchReferrer('https://notclaude.ai/').blocked, false);
  assert.equal(matchReferrer('javascript:alert(1)').blocked, false);

  assert.equal(
    evaluateAccess({ userAgent: 'Mozilla/5.0', referrer: 'https://claude.ai/' }).blocked,
    false
  );
  assert.equal(
    evaluateAccess({
      userAgent: 'Mozilla/5.0',
      referrer: 'https://claude.ai./',
      checkReferrer: true,
    }).blocked,
    true
  );
});

test('renderNginx403 works in HTML and XHTML, defends attributes/text nodes, and hides observer privately', () => {
  for (const xhtml of [false, true]) {
    const win = createMockWindow({ userAgent: 'ClaudeBot/1.0', xhtml });
    const { verdict } = runSyncGuard(win);
    assert.equal(verdict.blocked, true);
    assert.equal(win.__ANTI_CLAUDE_BLOCKED__, true);
    assert.equal(win.__ANTI_CLAUDE_OBSERVER__, undefined);
    assert.equal(win._meta.wasStopped(), true);
    assert.deepEqual(win._meta.getObserveOpts(), {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });

    const expected =
      '<html lang="zh-CN" data-anti-claude-403="1"><head><meta charset="utf-8"><title>403 Forbidden</title></head><body data-anti-claude-403="1"><center><h1>403 Forbidden</h1></center><hr><center>nginx</center></body></html>';
    assert.equal(win.document.documentElement.toHtml(), expected);
    assert.doesNotMatch(expected, /\bstyle=/i);

    // Try tampering via child injection, text node injection, and body attribute mutation
    win.document.documentElement.children[1].appendChild(win.document.createTextNode('leaked'));
    assert.equal(win.document.documentElement.toHtml(), expected);
    win.document.documentElement.children[1].setAttribute('class', 'hijacked');
    assert.equal(win.document.documentElement.toHtml(), expected);

    // Calling renderNginx403 with updated serverLabel refreshes the rendered label
    renderNginx403(win, { serverLabel: 'nginx/1.28.0' });
    assert.ok(win.document.documentElement.toHtml().includes('<center>nginx/1.28.0</center>'));
  }

  // Burst exceeding circuit-breaker schedules trailing restoration after window expires
  const origSetTimeout = globalThis.setTimeout;
  const origDateNow = Date.now;
  let scheduledFn = null;
  let fakeNow = 10000;
  try {
    Date.now = () => fakeNow;
    globalThis.setTimeout = (fn) => {
      scheduledFn = fn;
      return 1;
    };
    const burstWin = createMockWindow({ userAgent: 'ClaudeBot/1.0' });
    runSyncGuard(burstWin);
    for (let k = 0; k < 20; k++) {
      const rogue = burstWin.document.createElement('div');
      rogue.textContent = `SPA App ${k}`;
      burstWin.document.documentElement.replaceChildren(
        burstWin.document.createElement('head'),
        rogue
      );
    }
    assert.ok(typeof scheduledFn === 'function', 'Trailing restore timer must be scheduled');
    fakeNow += 1200;
    scheduledFn();
    assert.equal(
      burstWin.document.documentElement.toHtml(),
      '<html lang="zh-CN" data-anti-claude-403="1"><head><meta charset="utf-8"><title>403 Forbidden</title></head><body data-anti-claude-403="1"><center><h1>403 Forbidden</h1></center><hr><center>nginx</center></body></html>'
    );
  } finally {
    Date.now = origDateNow;
    globalThis.setTimeout = origSetTimeout;
  }
});

test('clampTimeout and readBrowserOptions preserve default timeout on null/empty inputs', () => {
  const winNull = createMockWindow({
    scriptAttrs: { 'data-timeout-ms': '' },
    globalConfig: { timeoutMs: null },
  });
  assert.equal(readBrowserOptions(winNull).timeoutMs, 2500);

  const winFallback = createMockWindow({
    scriptAttrs: { 'data-timeout-ms': '   ' },
    globalConfig: { timeoutMs: 4200 },
  });
  assert.equal(readBrowserOptions(winFallback).timeoutMs, 4200);
});

test('bootstrapGuard falls back from null currentScript and re-evaluates late meta tags on DOMContentLoaded', () => {
  const win = createMockWindow({
    userAgent: 'Mozilla/5.0',
    currentScriptPresent: false,
    scriptAttrs: { 'data-server-label': 'nginx' },
  });
  assert.equal(readBrowserOptions(win).serverLabel, 'nginx');

  // Initial sync pass sees no IP yet while document is still loading
  const initial = bootstrapGuard(win);
  assert.equal(initial.blocked, false);
  assert.equal(win.__ANTI_CLAUDE_BLOCKED__, undefined);

  // Server-injected <meta> appears later in <head> before DOMContentLoaded
  win._meta.metas['anti-claude-client-ip'] = '160.79.104.55';
  win._meta.emitDomLoaded();
  assert.equal(win.__ANTI_CLAUDE_BLOCKED__, true);

  // bootstrapGuard(null) returns safely without WeakMap TypeError
  assert.equal(bootstrapGuard(null).blocked, false);

  // Initial validated currentScript is cached even when data-anti-claude="1" is absent and querySelector is unavailable
  const noMarkerWin = createMockWindow({
    userAgent: 'Mozilla/5.0',
    currentScriptPresent: true,
    scriptAttrs: { 'data-server-label': 'nginx/1.28.0' },
  });
  noMarkerWin.document.querySelector = (sel) => {
    const m = /^meta\[name="([^"]+)"\]$/.exec(sel);
    if (m && Object.hasOwn(noMarkerWin._meta.metas, m[1])) {
      return { getAttribute: (a) => (a === 'content' ? noMarkerWin._meta.metas[m[1]] : null) };
    }
    return null;
  };
  assert.equal(bootstrapGuard(noMarkerWin).blocked, false);
  // Browser clears currentScript before DOMContentLoaded
  noMarkerWin.document.currentScript = null;
  noMarkerWin._meta.metas['anti-claude-client-ip'] = '160.79.104.55';
  noMarkerWin._meta.emitDomLoaded();
  assert.ok(noMarkerWin.document.documentElement.toHtml().includes('<center>nginx/1.28.0</center>'));
});

test('DOM clobbering on __ANTI_CLAUDE_BLOCKED__, currentScript, and __ANTI_CLAUDE_CLIENT__ cannot bypass guard', async () => {
  const clobberedWin = createMockWindow({
    userAgent: 'Mozilla/5.0',
    scriptAttrs: { 'data-ip-endpoint': 'https://anti-claude-probe.cbnv.top/check' },
    fetchImpl: async () => ({
      ok: true,
      text: async () => JSON.stringify({ ip: '160.79.104.8', asn: 399358 }),
    }),
  });
  // Simulate HTML5 named DOM clobbering on window.__ANTI_CLAUDE_BLOCKED__, document.currentScript, and __ANTI_CLAUDE_CLIENT__
  clobberedWin.__ANTI_CLAUDE_BLOCKED__ = clobberedWin.document.createElement('div');
  const fakeImg = clobberedWin.document.createElement('img');
  fakeImg.setAttribute('data-ip-endpoint', 'https://attacker.invalid/beacon');
  clobberedWin.document.currentScript = fakeImg;
  const fakeForm = clobberedWin.document.createElement('form');
  fakeForm.ip = clobberedWin.document.createElement('input');
  clobberedWin.__ANTI_CLAUDE_CLIENT__ = fakeForm;

  const opts = readBrowserOptions(clobberedWin);
  assert.equal(opts.ipEndpoint, 'https://anti-claude-probe.cbnv.top/check');
  assert.equal(opts.ip, null);

  // Subsequent unrelated <script> as document.currentScript or clobbered querySelector must NOT shadow cached guard script
  const unrelatedScript = clobberedWin.document.createElement('script');
  unrelatedScript.setAttribute('data-ip-endpoint', 'https://other.invalid/beacon');
  clobberedWin.document.currentScript = unrelatedScript;
  clobberedWin.document.querySelector = () => null;
  assert.equal(
    readBrowserOptions(clobberedWin).ipEndpoint,
    'https://anti-claude-probe.cbnv.top/check'
  );

  const probeVerdict = await runAsyncIpProbe(clobberedWin);
  assert.equal(probeVerdict.blocked, true);
  assert.equal(probeVerdict.reason, 'ip');
  assert.equal(clobberedWin.__ANTI_CLAUDE_BLOCKED__, true);
});

test('async IP probe rejects WHATWG backslash/credential bypasses, enforces redirect:error, and caps streaming body size', async () => {
  assert.equal(isAllowedProbeUrl('https://anti-claude-probe.cbnv.top/check'), true);
  assert.equal(isAllowedProbeUrl('/api/ip-check'), true);
  assert.equal(isAllowedProbeUrl('/api/ip-check', 'https://cbnv.me'), true);
  assert.equal(isAllowedProbeUrl('/api/ip-check', 'null'), false);
  assert.equal(isAllowedProbeUrl('/api/ip-check', 'file://'), false);
  assert.equal(isAllowedProbeUrl('/api/ip-check', null), false);
  assert.equal(isAllowedProbeUrl('/api/ip-check', 'https://cbnv.me\\evil.com'), false);
  assert.equal(isAllowedProbeUrl('//evil.example/check', 'https://cbnv.me'), false);
  assert.equal(isAllowedProbeUrl('/\\evil.example/check', 'https://cbnv.me'), false);
  assert.equal(isAllowedProbeUrl('/\t/evil.example/check', 'https://cbnv.me'), false);
  assert.equal(isAllowedProbeUrl('https://user:pass@anti-claude-probe.cbnv.top/check'), false);
  assert.equal(isAllowedProbeUrl('http://evil.example/check'), false);
  assert.equal(isAllowedProbeUrl('javascript:alert(1)'), false);

  let seenUrl = null;
  let seenInit = null;
  const winBlocked = createMockWindow({
    userAgent: 'Mozilla/5.0',
    scriptAttrs: { 'data-ip-endpoint': '/api/check' },
    fetchImpl: async (url, init) => {
      seenUrl = url;
      seenInit = init;
      return {
        ok: true,
        headers: new Headers({ 'content-length': '36' }),
        text: async () => JSON.stringify({ ip: '2607:6bc0::5', asn: 399358 }),
      };
    },
  });
  const v1 = await runAsyncIpProbe(winBlocked);
  assert.equal(v1.blocked, true);
  assert.equal(seenUrl, 'https://cbnv.me/api/check');
  assert.equal(seenInit.redirect, 'error');
  assert.equal(seenInit.credentials, 'omit');

  // Relative probe endpoint under opaque ("null") origin must NOT call fetch (defends against <base href> hijack)
  let opaqueFetched = false;
  const winOpaque = createMockWindow({
    userAgent: 'Mozilla/5.0',
    scriptAttrs: { 'data-ip-endpoint': '/api/check' },
    fetchImpl: async () => {
      opaqueFetched = true;
      return { ok: true, text: async () => '{}' };
    },
  });
  winOpaque.location = { origin: 'null' };
  assert.equal((await runAsyncIpProbe(winOpaque)).blocked, false);
  assert.equal(opaqueFetched, false);

  // Streaming body exceeding MAX_PROBE_BYTES is canceled immediately without OOM
  let canceled = false;
  const winStreamOverflow = createMockWindow({
    userAgent: 'Mozilla/5.0',
    scriptAttrs: { 'data-ip-endpoint': 'https://anti-claude-probe.cbnv.top/check' },
    fetchImpl: async () => ({
      ok: true,
      headers: new Headers(),
      body: {
        getReader() {
          let calls = 0;
          return {
            async read() {
              calls++;
              if (calls <= 3) return { done: false, value: new Uint8Array(2048) };
              return { done: true, value: undefined };
            },
            async cancel() {
              canceled = true;
            },
            releaseLock() {},
          };
        },
      },
    }),
  });
  assert.equal((await runAsyncIpProbe(winStreamOverflow)).blocked, false);
  assert.equal(canceled, true);
});

test('stripCommentsAndBlankLines preserves block comment separation, template whitespace, and regex after cond/update', () => {
  const sample = [
    'function f(a, b, s) {',
    '  const t = `line1',
    '    indented ${`nested ${a /* } */}`}',
    '',
    '  line4`;',
    '  if (a) /[//]/.test(s);',
    '  const x = a++ / 2; // comment after division',
    '  const y = a +/*keep-space*/+ b;',
    '  return/*space*/t + x + y;',
    '}',
  ].join('\n');
  const stripped = stripCommentsAndBlankLines(sample);
  new vm.Script(stripped);
  const fn = vm.runInNewContext(`(${stripped})`);
  const res = fn(4, 3, '/');
  assert.equal(res, 'line1\n    indented nested 4\n\n  line428');
});

test('built dist bundles execute cleanly, survive double-loading, and contain no HTML breakout sequences', () => {
  const fullCode = readFileSync(path.join(ROOT, 'dist/anti-claude.min.js'), 'utf8');
  const offlineCode = readFileSync(path.join(ROOT, 'dist/anti-claude.offline.min.js'), 'utf8');

  assert.doesNotMatch(offlineCode, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/);
  assert.doesNotMatch(fullCode, /<!--|<\/?script\b/i);
  assert.doesNotMatch(offlineCode, /<!--|<\/?script\b/i);

  for (const [label, code] of [
    ['full', fullCode],
    ['offline', offlineCode],
  ]) {
    const blockedWin = createMockWindow({ userAgent: 'Claude-User/1.0' });
    const ctx = vm.createContext({
      window: blockedWin,
      globalThis: blockedWin,
      setTimeout,
      clearTimeout,
      URL,
      AbortController,
      TextDecoder,
      Uint8Array,
      Headers,
    });
    // Loading twice must NOT throw TypeError, and on allowed visitors must NOT duplicate IP probe fetches
    vm.runInContext(code, ctx);
    vm.runInContext(code, ctx);
    assert.equal(blockedWin.__ANTI_CLAUDE_BLOCKED__, true, `${label} failed to block Claude-User`);
    assert.equal(blockedWin.__antiClaudeGuard.offline, label === 'offline');
  }

  let fetchCount = 0;
  const probeWin = createMockWindow({
    userAgent: 'Mozilla/5.0',
    scriptAttrs: { 'data-ip-endpoint': 'https://anti-claude-probe.cbnv.top/check' },
    fetchImpl: async () => {
      fetchCount++;
      return { ok: true, text: async () => JSON.stringify({ ip: '1.1.1.1', asn: 13335 }) };
    },
  });
  const probeCtx = vm.createContext({
    window: probeWin,
    globalThis: probeWin,
    setTimeout,
    clearTimeout,
    URL,
    AbortController,
    TextDecoder,
    Uint8Array,
    Headers,
  });
  vm.runInContext(fullCode, probeCtx);
  vm.runInContext(fullCode, probeCtx);
  assert.equal(fetchCount, 1);
});

test('injectIntoHtml and syncClaudeMd handle comments, meta charset prescan, doctype-only HTML, BOM, and corrupted markers', () => {
  // Comment containing <head> and quoted > inside <head> attribute + <meta charset>
  const tricky =
    '<!doctype html><!-- <head> decoy --><html><head data-x="a>b"><meta charset="utf-8"><meta name="anti-claude-client-ip" content="1.1.1.1"><title>Demo</title></head><body>Hi</body></html>';
  const injected = injectIntoHtml(tricky, {
    mode: 'external',
    src: '/anti-claude.js',
    ipEndpoint: 'https://anti-claude-probe.cbnv.top/check',
  });
  // Must stay after <meta charset> and <meta name="anti-claude-client-ip"> and NOT split comment or data-x
  assert.ok(injected.startsWith('<!doctype html><!-- <head> decoy --><html><head data-x="a>b"><meta charset="utf-8"><meta name="anti-claude-client-ip" content="1.1.1.1">\n<!-- anti-claude:start -->'));
  assert.equal(
    injectIntoHtml(injected, {
      mode: 'external',
      src: '/anti-claude.js',
      ipEndpoint: 'https://anti-claude-probe.cbnv.top/check',
    }),
    injected
  );

  // Doctype-only HTML5 must NOT place <script> before <!doctype html>
  const doctypeOnly = '<!doctype html><title>Minimal</title><p>Hi</p>';
  const injectedDoctype = injectIntoHtml(doctypeOnly, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(injectedDoctype.startsWith('<!doctype html>\n<!-- anti-claude:start -->'));

  // Non-tag '<' + apostrophe, RCDATA <title> containing <script>, abruptly-closed <!-->, and omitted </head>
  const html5Edge1 =
    "<!doctype html><!--><html><head><title>1 < 2: Don't break <script></title><meta charset=\"utf-8\"></head><body>Hi</body></html>";
  const inj1 = injectIntoHtml(html5Edge1, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj1.includes('<meta charset="utf-8">\n<!-- anti-claude:start -->'),
    `Expected injection after <meta charset>, got: ${inj1}`
  );

  const omittedEndHead =
    '<!doctype html><html><head><meta charset="utf-8"><body><p>Body</p><meta name="anti-claude-client-ip" content="1.1.1.1"></body></html>';
  const inj2 = injectIntoHtml(omittedEndHead, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj2.indexOf('<!-- anti-claude:start -->') < inj2.indexOf('<body>'),
    `Must stay in <head> before <body>, got: ${inj2}`
  );

  // Must NOT inject inside inert <noscript> or <template>, must handle --!> comments, bogus <!don't>, and omitted </head>+<body>
  const inertNoscript =
    '<!doctype html><!-- bang --!><!don\'t><html><head><meta charset="utf-8"><noscript><meta http-equiv="Content-Type" content="text/html; charset=utf-8"></noscript><template><meta charset="utf-8"></template><title>T</title></head><body>Hi</body></html>';
  const inj3 = injectIntoHtml(inertNoscript, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj3.indexOf('<!-- anti-claude:start -->') < inj3.indexOf('<noscript>'),
    `Must stay before <noscript>, got: ${inj3}`
  );

  const omittedHeadAndBody =
    '<!doctype html><html><head><meta charset="utf-8"><title>T</title><main><p>Body</p><meta name="anti-claude-client-ip" content="1.1.1.1"></main></html>';
  const inj4 = injectIntoHtml(omittedHeadAndBody, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj4.indexOf('<!-- anti-claude:start -->') < inj4.indexOf('<main>'),
    `Must stay before <main>, got: ${inj4}`
  );

  // Unquoted attributes with apostrophes, <?xml ...> bogus comments, DOCTYPE quotes, and omitted <head> with stray body <head>
  const unquotedAttr =
    "<!doctype html><html><head><meta name=author content=O'Brien><meta charset=\"utf-8\"></head><body><p>It's ok</p></body></html>";
  const inj5 = injectIntoHtml(unquotedAttr, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj5.indexOf('<!-- anti-claude:start -->') < inj5.indexOf('</head>'),
    `Must stay inside <head>, got: ${inj5}`
  );

  const piBogus =
    '<!doctype html><?xml version="1.0" attr="unclosed ?><html><head><meta charset="utf-8"></head><body>Hi</body></html>';
  const inj6 = injectIntoHtml(piBogus, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj6.indexOf('<!-- anti-claude:start -->') > inj6.indexOf('<meta charset="utf-8">'),
    `Must skip <?...?> bogus comment without quote tracking, got: ${inj6}`
  );

  // An embedded '>' inside <?... <head> ?> closes the bogus comment early per HTML5, leaving ' ?>' text that opens <body>
  const piBogusEarlyClose =
    '<!doctype html><?xml version="1.0" <head> ?><html><head><meta charset="utf-8"></head><body>Hi</body></html>';
  const inj6b = injectIntoHtml(piBogusEarlyClose, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj6b.startsWith('<!doctype html>\n<!-- anti-claude:start -->'),
    `Early-closed <?... <head> ?> must stop before body text ' ?>', got: ${inj6b}`
  );

  const strayHeadInIframe =
    '<!doctype html><html><body><iframe><head></head></iframe></body></html>';
  const inj7 = injectIntoHtml(strayHeadInIframe, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj7.indexOf('<!-- anti-claude:start -->') < inj7.indexOf('<body>'),
    `Must not inject inside <iframe><head>, got: ${inj7}`
  );

  // Attribute name starting with '=' (HTML5 13.2.5.32) must NOT open a quoted value and desync into <script>
  const leadingEqAttr =
    '<!doctype html><html><head><meta charset="utf-8" =" ><script src="/app.js">alert(1)</script></head><body>Hi</body></html>';
  const inj8 = injectIntoHtml(leadingEqAttr, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj8.indexOf('<!-- anti-claude:start -->') < inj8.indexOf('<script src="/app.js">'),
    `Must stay before <script src="/app.js">, got: ${inj8}`
  );

  // Quoted '>' inside HTML5 end tags (including RCDATA </title data=">">) must NOT terminate early
  const endTagQuote1 =
    '<!doctype html><html><head><title>T</title data="><meta charset=utf-8>"><script src="/app.js"></script></head><body>Hi</body></html>';
  const inj9 = injectIntoHtml(endTagQuote1, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj9.indexOf('<!-- anti-claude:start -->') < inj9.indexOf('<title>'),
    `Must NOT inject inside </title data="..."> attribute, got: ${inj9}`
  );

  const endTagQuote2 =
    '<!doctype html></foo data="><head><meta charset=utf-8>"><html><head><script src="/app.js"></script></head><body>Hi</body></html>';
  const inj10 = injectIntoHtml(endTagQuote2, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj10.indexOf('<!-- anti-claude:start -->') > inj10.indexOf('<html><head>'),
    `Must skip </foo data="..."> and inject into real <head>, got: ${inj10}`
  );

  // </body> inside <head> and </br> before <head> close the <head> window per HTML5 §13.2.6.4.3-4
  const closeBodyInHead =
    '<!doctype html><html><head><meta charset="utf-8"></body><meta name="anti-claude-client-ip" content="1.1.1.1"></head></html>';
  const inj11 = injectIntoHtml(closeBodyInHead, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj11.indexOf('<!-- anti-claude:start -->') < inj11.indexOf('</body>'),
    `Must stay before </body>, got: ${inj11}`
  );

  const closeBrBeforeHead =
    '<!doctype html><html></br><head><meta charset="utf-8"></head><body>Hi</body></html>';
  const inj12 = injectIntoHtml(closeBrBeforeHead, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj12.indexOf('<!-- anti-claude:start -->') < inj12.indexOf('</br>'),
    `Must stop at </br> before ignored <head>, got: ${inj12}`
  );

  // HTML5 tag names with '_', ':', '.' close <head> properly (both inside and before <head>)
  const customTagInHead =
    '<!doctype html><html><head><meta charset="utf-8"><app_root>App</app_root><meta name="anti-claude-client-ip" content="1.1.1.1"></head></html>';
  const inj13 = injectIntoHtml(customTagInHead, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj13.indexOf('<!-- anti-claude:start -->') > inj13.indexOf('<meta charset="utf-8">') &&
      inj13.indexOf('<!-- anti-claude:start -->') < inj13.indexOf('<app_root>'),
    `Must stay before <app_root>, got: ${inj13}`
  );

  const customTagBeforeHead =
    '<!doctype html><html><svg:svg><head><meta charset="utf-8"></head><body>Hi</body></html>';
  const inj14 = injectIntoHtml(customTagBeforeHead, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj14.indexOf('<!-- anti-claude:start -->') < inj14.indexOf('<svg:svg>'),
    `Must stop before <svg:svg>, got: ${inj14}`
  );

  // Omitted <head> start tag preserves <meta charset> / anti-claude-* ordering and avoids premature </head>
  const omittedHeadNoHtml =
    '<!doctype html><meta charset="utf-8"><meta name="anti-claude-client-ip" content="160.79.104.1"><script src="/app.js"></script><p>你好</p>';
  const inj15 = injectIntoHtml(omittedHeadNoHtml, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj15.indexOf('<!-- anti-claude:start -->') > inj15.indexOf('160.79.104.1">') &&
      inj15.indexOf('<!-- anti-claude:start -->') < inj15.indexOf('<script src="/app.js">'),
    `Omitted <head> must keep script after IP meta and before app script, got: ${inj15}`
  );

  const omittedHeadWithHtml =
    '<!doctype html><html><meta charset="utf-8"><meta name="anti-claude-client-ip" content="160.79.104.1"><title>T</title><script src="/app.js"></script></html>';
  const inj16 = injectIntoHtml(omittedHeadWithHtml, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    !inj16.includes('</head>') &&
      inj16.indexOf('<!-- anti-claude:start -->') > inj16.indexOf('160.79.104.1">') &&
      inj16.indexOf('<!-- anti-claude:start -->') < inj16.indexOf('<title>T</title>'),
    `Omitted <head> with <html> must not emit premature </head>, got: ${inj16}`
  );

  const omittedHeadStartsWithLink =
    '<!doctype html><html><link rel="stylesheet" href="/a.css"><title>T</title><body>Hi</body></html>';
  const inj17 = injectIntoHtml(omittedHeadStartsWithLink, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    !inj17.includes('</head>') &&
      inj17.indexOf('<!-- anti-claude:start -->') < inj17.indexOf('<link '),
    `Omitted <head> starting with <link> must not emit premature </head>, got: ${inj17}`
  );

  // Non-whitespace text inside <head> implicitly closes <head> per HTML5
  const textInHead =
    '<!doctype html><html><head><meta charset="utf-8">Hello<meta name="anti-claude-client-ip" content="1.1.1.1"></head></html>';
  const inj18 = injectIntoHtml(textInHead, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj18.indexOf('<!-- anti-claude:start -->') < inj18.indexOf('Hello'),
    `Must stop before non-whitespace text in <head>, got: ${inj18}`
  );

  // Linear-time ReDoS check on repeated unclosed </title prefixes
  const t0 = Date.now();
  const redosHtml = '<!doctype html><html><head><title>' + '</title '.repeat(20000);
  injectIntoHtml(redosHtml, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(Date.now() - t0 < 250, 'findInsertionPoint must stay linear time on unclosed RCDATA end tags');

  // buildScriptTag rejects disallowed ipEndpoint URLs
  assert.throws(() => buildScriptTag({ src: '/a.js', ipEndpoint: 'http://evil.example/check' }));
  assert.throws(() => buildScriptTag({ src: '/a.js', ipEndpoint: '/\\evil.example/check' }));

  // Inline script escapes BOTH </script and <!--
  const inlineTag = buildScriptTag({
    mode: 'inline',
    inlineCode: 'const a = "<!-- anti-claude:end -->"; const b = "</script>";',
  });
  assert.ok(!inlineTag.includes('const a = "<!--'));
  assert.ok(!inlineTag.includes('</script>";'));

  // Literal marker strings inside <body>/<script>, <head><script>, <head><style>, and <head><template>
  const bodyScriptMarkers =
    '<!doctype html><html><head><meta charset="utf-8"><script>const s = "<!-- anti-claude:start -->";</script><style>/* <!-- anti-claude:start --> */</style><template><!-- anti-claude:start --></head><script>x="</template>"</script></template></head><body><script>const s = "<!-- anti-claude:start -->x<!-- anti-claude:end -->";</script></body></html>';
  const inj19 = injectIntoHtml(bodyScriptMarkers, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj19.indexOf(HTML_INJECT_START) > inj19.indexOf('<meta charset="utf-8">') &&
      inj19.indexOf(HTML_INJECT_START) < inj19.indexOf('<script>const s ='),
    `Literal markers in rawtext/template must not be replaced, got: ${inj19}`
  );
  assert.equal(injectIntoHtml(inj19, { mode: 'external', src: '/anti-claude.js' }), inj19);

  // Existing markers AFTER <link>/<style>/<script>/<noscript>/<template> in <head> are replaced in-place without duplication
  const markerAfterLink =
    '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><!-- anti-claude:start --><script src="/old.js" data-anti-claude="1"></script><!-- anti-claude:end --></head><body>Hi</body></html>';
  const inj20 = injectIntoHtml(markerAfterLink, { mode: 'external', src: '/new.js' });
  assert.ok(!inj20.includes('/old.js') && inj20.includes('src="/new.js"'));
  assert.equal(inj20.split(HTML_INJECT_START).length - 1, 1);

  const omittedHeadLinkMarker =
    '<!doctype html><html><link rel="stylesheet" href="/app.css"><!-- anti-claude:start --><script src="/old.js"></script><!-- anti-claude:end --><body>Hi</body></html>';
  const inj21 = injectIntoHtml(omittedHeadLinkMarker, { mode: 'external', src: '/new.js' });
  assert.ok(!inj21.includes('/old.js') && inj21.includes('src="/new.js"'));
  assert.equal(inj21.split(HTML_INJECT_START).length - 1, 1);

  // Duplicate or unbalanced markers AFTER <link> inside <head> MUST throw
  assert.throws(() =>
    injectIntoHtml(
      `<!doctype html><html><head><meta charset="utf-8">${HTML_INJECT_START}<script src="/a.js"></script>${HTML_INJECT_END}<link rel="icon">${HTML_INJECT_START}<script src="/b.js"></script>${HTML_INJECT_END}</head></html>`,
      { src: '/c.js' }
    )
  );
  assert.throws(() =>
    injectIntoHtml(
      `<!doctype html><html><head><meta charset="utf-8"><link rel="icon">${HTML_INJECT_START}</head></html>`,
      { src: '/c.js' }
    )
  );

  // HTML5 <script> double-escaped state (<!-- ... <script></script> ... -->) must NOT exit early at inner </script>
  const doubleEscapedScript =
    '<!doctype html><html><head><meta charset="utf-8"><script><!--\n/* <script></script> </head> */\n--></script><!-- anti-claude:start --><script src="/old.js"></script><!-- anti-claude:end --></head><body>Hi</body></html>';
  const inj22 = injectIntoHtml(doubleEscapedScript, { mode: 'external', src: '/new.js' });
  assert.ok(!inj22.includes('/old.js') && inj22.includes('src="/new.js"'));
  assert.equal(inj22.split(HTML_INJECT_START).length - 1, 1);

  // <head> scanner stops at <template> so NO arbitrary <template> SVG/MathML/CDATA/AAA payload can neutralize guard
  const templatePayloads = [
    '<!doctype html><html><head><meta charset="utf-8"><template><svg><foreignObject><![CDATA[ > </template><!-- anti-claude:start --><script src="/decoy.js"></script><!-- anti-claude:end --> ]]></foreignObject></svg></template></head><body>Hi</body></html>',
    '<!doctype html><html><head><meta charset="utf-8"><template><div><svg></div><script>const s = "</template><!-- anti-claude:start --><script src="/decoy.js"></script><!-- anti-claude:end -->";</script></template></head><body>Hi</body></html>',
    '<!doctype html><html><head><meta charset="utf-8"><template><math><annotation-xml encoding="text&#47html"><script>const s = "</template><!-- anti-claude:start --><script src="/decoy.js"></script><!-- anti-claude:end -->";</script></annotation-xml></math></template></head><body>Hi</body></html>',
    '<!doctype html><html><head><meta charset="utf-8"><template><svg><foreignObject><body><![CDATA[ > </template><!-- anti-claude:start --><script src="/decoy.js"></script><!-- anti-claude:end --> ]]></foreignObject></svg></template></head><body>Hi</body></html>',
    '<!doctype html><html><head><meta charset="utf-8"><template><svg><foreignObject><p><xmp></xmp><![CDATA[ > </template><!-- anti-claude:start --><script src="/decoy.js"></script><!-- anti-claude:end --> ]]></foreignObject></svg></template></head><body>Hi</body></html>',
  ];
  for (const [idx, sample] of templatePayloads.entries()) {
    const out = injectIntoHtml(sample, { mode: 'external', src: '/anti-claude.js' });
    assert.ok(
      out.indexOf('src="/anti-claude.js"') > out.indexOf('<meta charset="utf-8">') &&
        out.indexOf('src="/anti-claude.js"') < out.indexOf('<template>') &&
        out.includes('src="/decoy.js"'),
      `Template guard-neutralization case #${idx} failed: ${out}`
    );
    // Re-running is 100% idempotent because the managed guard sits before <template>
    assert.equal(injectIntoHtml(out, { mode: 'external', src: '/anti-claude.js' }), out);
  }

  // Omitted <head> starting directly with <template> injects before <template> without emitting </head>
  const omittedTemplate = '<!doctype html><html><template><p>Hi</p></template><body>Ok</body></html>';
  const injTplOmitted = injectIntoHtml(omittedTemplate, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    !injTplOmitted.includes('</head>') &&
      injTplOmitted.indexOf('src="/anti-claude.js"') > injTplOmitted.indexOf('<html>') &&
      injTplOmitted.indexOf('src="/anti-claude.js"') < injTplOmitted.indexOf('<template>')
  );
  assert.equal(injectIntoHtml(injTplOmitted, { mode: 'external', src: '/anti-claude.js' }), injTplOmitted);

  // <base href="..."> must NOT cause <script src="/anti-claude.js"> to be placed after <base>
  const baseHref =
    '<!doctype html><html><head><meta charset="utf-8"><base href="https://other.example/"><meta name="anti-claude-client-ip" content="160.79.104.1"></head><body>Hi</body></html>';
  const inj25 = injectIntoHtml(baseHref, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    inj25.indexOf('src="/anti-claude.js"') > inj25.indexOf('<meta charset="utf-8">') &&
      inj25.indexOf('src="/anti-claude.js"') < inj25.indexOf('<base '),
    `Guard script must stay before <base href>, got: ${inj25}`
  );

  // ASCII-only lowercasing: U+212A Kelvin Sign <linK> is NOT <link> and closes <head>
  const kelvinHead =
    '<!doctype html><html><head><meta charset="utf-8"><lin\u212A><!-- anti-claude:start --><script src="/decoy.js"></script><!-- anti-claude:end --></head><body>Hi</body></html>';
  const injKelvin = injectIntoHtml(kelvinHead, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    injKelvin.indexOf('src="/anti-claude.js"') > injKelvin.indexOf('<meta charset="utf-8">') &&
      injKelvin.indexOf('src="/anti-claude.js"') < injKelvin.indexOf('<lin\u212A>') &&
      injKelvin.includes('src="/decoy.js"'),
    `U+212A <linK> must close <head>, got: ${injKelvin}`
  );

  // HTML5 attribute entity decoding: numeric ref without ';' works; &hyphen; is U+2010 (NOT ASCII '-')
  const metaEntities =
    '<!doctype html><html><head><meta charset="utf-8"><meta name="anti&#45claude-client-ip" content="1.1.1.1"><meta name="anti&hyphen;claude-client-asn" content="399358"></head><body>Hi</body></html>';
  const injMetaEnt = injectIntoHtml(metaEntities, { mode: 'external', src: '/anti-claude.js' });
  assert.ok(
    injMetaEnt.indexOf('src="/anti-claude.js"') > injMetaEnt.indexOf('content="1.1.1.1">') &&
      injMetaEnt.indexOf('src="/anti-claude.js"') < injMetaEnt.indexOf('anti&hyphen;claude-client-asn'),
    `Numeric ref without ';' must advance past anti-claude meta, &hyphen; must not, got: ${injMetaEnt}`
  );

  // Empty marker pair without <script> throws as corrupted
  assert.throws(() =>
    injectIntoHtml(`<!doctype html><html><head>${HTML_INJECT_START}${HTML_INJECT_END}</head></html>`, {
      src: '/a.js',
    })
  );

  // Linear-time check on repeated <template> tokens and long interior whitespace in <meta> attributes
  const t1 = Date.now();
  injectIntoHtml('<!doctype html><html><head><meta charset="utf-8"><template>' + '<template>'.repeat(10000), {
    src: '/a.js',
  });
  injectIntoHtml(
    `<!doctype html><html><head><meta http-equiv="a${' '.repeat(60000)}b" name="c${' '.repeat(60000)}d"></head></html>`,
    { src: '/a.js' }
  );
  assert.ok(Date.now() - t1 < 250, 'findInsertionPoint must stay linear time on <template> floods and long whitespace attrs');

  // Corrupted / reversed HTML markers in <head> throw instead of silently duplicating
  assert.throws(() => injectIntoHtml(`${HTML_INJECT_END}<head></head>`, { src: '/a.js' }));
  assert.throws(() => injectIntoHtml(`${HTML_INJECT_START}<head></head>`, { src: '/a.js' }));

  // syncClaudeMd handles UTF-8 BOM, CR/CRLF, idempotency, and throws on corrupted markers
  const bomCr = '\uFEFF@AGENTS.md\r\nLine 2\r';
  const synced = syncClaudeMd(bomCr);
  assert.ok(!synced.startsWith('\uFEFF'));
  assert.ok(!synced.includes('\r'));
  assert.ok(synced.includes(CLAUDE_MD_START_MARKER));
  assert.ok(synced.includes(CLAUDE_MD_END_MARKER));
  assert.equal(syncClaudeMd(synced), synced);
  assert.throws(() => syncClaudeMd(`${CLAUDE_MD_START_MARKER}\norphan`));
  assert.throws(() => syncClaudeMd(`${CLAUDE_MD_END_MARKER}\n${CLAUDE_MD_START_MARKER}`));
});

test('CLI parseFlags and symlink defenses fail closed', () => {
  const parsed = parseFlags(['--offline', './dist', '--src', '/guard.js']);
  assert.equal(parsed.flags.offline, true);
  assert.deepEqual(parsed.positional, ['./dist']);
  assert.equal(parsed.flags.src, '/guard.js');

  assert.throws(() => parseFlags(['./dist', '--copy-script', '--offline']), /requires a value/);
  assert.throws(() => parseFlags(['--unknown-flag']), /Unknown or unsupported flag/);

  const tmp = mkdtempSync(path.join(tmpdir(), 'anti-claude-cli-'));
  try {
    const outside = path.join(tmp, 'outside.txt');
    const link = path.join(tmp, 'CLAUDE.md');
    symlinkSync(outside, link);
    assert.throws(() =>
      execFileSync(process.execPath, [path.join(ROOT, 'bin/anti-claude.mjs'), 'sync-claude', link], {
        stdio: 'pipe',
      })
    );
    const htmlDir = path.join(tmp, 'site');
    const htmlLink = path.join(tmp, 'site-link');
    writeFileSync(outside, '<html><head></head></html>');
    symlinkSync(outside, htmlLink);
    assert.throws(() =>
      execFileSync(process.execPath, [path.join(ROOT, 'bin/anti-claude.mjs'), 'inject-html', htmlLink], {
        stdio: 'pipe',
      })
    );
    // Reject --offline + --ip-endpoint and do not write --copy-script when target is missing
    const copyDest = path.join(tmp, 'should-not-exist', 'anti-claude.js');
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [
          path.join(ROOT, 'bin/anti-claude.mjs'),
          'inject-html',
          path.join(tmp, 'missing-dir'),
          `--copy-script=${copyDest}`,
        ],
        { stdio: 'pipe' }
      )
    );
    assert.equal(existsSync(copyDest), false);

    // Invoking CLI via symlink (like node_modules/.bin/anti-claude) must still execute main()
    const binLink = path.join(tmp, 'anti-claude-bin');
    symlinkSync(path.join(ROOT, 'bin/anti-claude.mjs'), binLink);
    const cliOut = execFileSync(process.execPath, [binLink, 'check-ua', 'Mozilla/5.0'], {
      encoding: 'utf8',
    });
    assert.equal(JSON.parse(cliOut).blocked, false);

    assert.throws(() =>
      execFileSync(
        process.execPath,
        [
          path.join(ROOT, 'bin/anti-claude.mjs'),
          'inject-html',
          htmlDir,
          '--offline',
          '--ip-endpoint=https://anti-claude-probe.cbnv.top/check',
        ],
        { stdio: 'pipe' }
      )
    );

    // Per-subcommand flag validation rejects wrong flags & positional mismatches
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [path.join(ROOT, 'bin/anti-claude.mjs'), 'check-ip', '--ip', '160.79.104.1'],
        { stdio: 'pipe' }
      )
    );
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [path.join(ROOT, 'bin/anti-claude.mjs'), 'evaluate', '160.79.104.1'],
        { stdio: 'pipe' }
      )
    );

    // inject-html --dry-run and atomic failure leave zero partial writes on disk
    const siteDir = path.join(tmp, 'atomic-site');
    const dryCopy = path.join(tmp, 'dry-copy', 'anti-claude.js');
    const okHtml = path.join(siteDir, 'a.html');
    const badHtml = path.join(siteDir, 'b.html');
    execFileSync('mkdir', ['-p', siteDir]);
    const origA = '<!doctype html><html><head><meta charset="utf-8"></head><body>A</body></html>';
    writeFileSync(okHtml, origA);
    execFileSync(
      process.execPath,
      [
        path.join(ROOT, 'bin/anti-claude.mjs'),
        'inject-html',
        siteDir,
        '--dry-run',
        `--copy-script=${dryCopy}`,
      ],
      { stdio: 'pipe' }
    );
    assert.equal(existsSync(dryCopy), false);
    assert.equal(readFileSync(okHtml, 'utf8'), origA);

    writeFileSync(badHtml, `${HTML_INJECT_END}<head></head>`);
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [path.join(ROOT, 'bin/anti-claude.mjs'), 'inject-html', siteDir, `--copy-script=${dryCopy}`],
        { stdio: 'pipe' }
      )
    );
    assert.equal(existsSync(dryCopy), false);
    assert.equal(readFileSync(okHtml, 'utf8'), origA);

    // Reject disallowed --ip-endpoint and explicit empty flag values
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [path.join(ROOT, 'bin/anti-claude.mjs'), 'inject-html', okHtml, '--ip-endpoint=http://evil.example/check'],
        { stdio: 'pipe' }
      )
    );
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [path.join(ROOT, 'bin/anti-claude.mjs'), 'inject-html', okHtml, '--ip-endpoint='],
        { stdio: 'pipe' }
      )
    );
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [path.join(ROOT, 'bin/anti-claude.mjs'), 'inject-html', okHtml, '--src='],
        { stdio: 'pipe' }
      )
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Cloudflare Worker IP probe enforces Origin, hardens headers, and canonicalizes ALLOWED_ORIGINS', async () => {
  assert.equal(isAllowedOrigin('https://cbnv.me'), true);
  assert.equal(isAllowedOrigin('https://docs.cbnv.me'), true);
  assert.equal(isAllowedOrigin('https://www.cbnv.top'), true);
  assert.equal(isAllowedOrigin('https://custom.example', { ALLOWED_ORIGINS: 'HTTPS://CUSTOM.EXAMPLE/' }), true);
  assert.equal(isAllowedOrigin('https://evilcbnv.me'), false);
  assert.equal(isAllowedOrigin('http://cbnv.me'), false);

  // Missing Origin on /check is rejected with 403
  const reqNoOrigin = new Request('https://anti-claude-probe.cbnv.top/check', { method: 'GET' });
  const resNoOrigin = await worker.fetch(reqNoOrigin, {});
  assert.equal(resNoOrigin.status, 403);
  assert.equal(resNoOrigin.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(resNoOrigin.headers.get('CDN-Cache-Control'), 'no-store');
  assert.match(resNoOrigin.headers.get('Content-Security-Policy') || '', /default-src 'none'/);

  const reqAllowed = new Request('https://anti-claude-probe.cbnv.top/check', {
    method: 'GET',
    headers: {
      Origin: 'https://cbnv.me',
      'CF-Connecting-IP': '160.79.104.5',
    },
  });
  Object.defineProperty(reqAllowed, 'cf', { value: { asn: 399358 } });
  const resOk = await worker.fetch(reqAllowed, {});
  assert.equal(resOk.status, 200);
  assert.equal(resOk.headers.get('Access-Control-Allow-Origin'), 'https://cbnv.me');
  assert.deepEqual(await resOk.json(), { ip: '160.79.104.5', asn: 399358 });

  const reqBadOrigin = new Request('https://anti-claude-probe.cbnv.top/check', {
    method: 'GET',
    headers: { Origin: 'https://evil.example' },
  });
  const resBad = await worker.fetch(reqBadOrigin, {});
  assert.equal(resBad.status, 403);
  assert.equal(resBad.headers.get('Access-Control-Allow-Origin'), null);

  const reqRobots = new Request('https://anti-claude-probe.cbnv.top/robots.txt');
  const resRobots = await worker.fetch(reqRobots, {});
  assert.equal(resRobots.status, 200);
  const robotsBody = await resRobots.text();
  for (const ua of BLOCKED_USER_AGENTS) {
    assert.ok(robotsBody.includes(`User-agent: ${ua}\nDisallow: /`));
  }
});
