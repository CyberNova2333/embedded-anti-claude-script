#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Deterministic zero-dependency bundler for embedded-anti-claude-script.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { CLAUDE_MD_BLOCK, POLICY_VERSION } from '../src/policy.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');
const TEMPLATES_DIR = path.join(ROOT, 'templates');

const HEADER_FULL = [
  '/*!',
  ' * embedded-anti-claude-script',
  ' * Copyright (c) 2026 CyberNova',
  ' * SPDX-License-Identifier: LicenseRef-MITNC-1.1',
  ' * Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE',
  ' * License: https://github.com/CyberNova2333/embedded-anti-claude-script/blob/main/LICENSE',
  ' */',
  '',
].join('\n');
const HEADER_OFFLINE = [
  '/*!',
  ' * embedded-anti-claude-script (offline zero-network)',
  ' * Copyright (c) 2026 CyberNova',
  ' * SPDX-License-Identifier: LicenseRef-MITNC-1.1',
  ' * Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE',
  ' * License: https://github.com/CyberNova2333/embedded-anti-claude-script/blob/main/LICENSE',
  ' */',
  '',
].join('\n');

function stripImportsAndExports(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inImport = false;
  for (const line of lines) {
    if (inImport) {
      if (/\bfrom\s+['"][^'"]+['"]\s*;?\s*$/.test(line)) {
        inImport = false;
      }
      continue;
    }
    if (/^\s*import\s+/.test(line)) {
      if (!/\bfrom\s+['"][^'"]+['"]\s*;?\s*$/.test(line)) {
        inImport = true;
      }
      continue;
    }
    if (/^\s*\/\/\s*SPDX-License-Identifier:/.test(line)) {
      continue;
    }
    out.push(line.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/, ''));
  }
  return out.join('\n').trim();
}

function stripProbeBlocks(source) {
  return source.replace(/\/\*\s*__PROBE_START__\s*\*\/[\s\S]*?\/\*\s*__PROBE_END__\s*\*\//g, '');
}

const REGEX_AFTER_WORD = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete',
  'new', 'else', 'do', 'yield', 'await', 'instanceof',
]);
const COND_PAREN_WORDS = new Set(['if', 'while', 'for', 'with']);

/**
 * Context-aware JS comment and blank-line stripper.
 * - Preserves strings, regex literals (including after if/while/for/with parens),
 *   and nested template literals (including verbatim whitespace inside templates).
 * - Replaces block comments with a space or newline to prevent token merging.
 */
export function stripCommentsAndBlankLines(code) {
  const len = code.length;
  let out = '';
  let i = 0;

  // Stack of active modes: { kind: 'code', parenKinds: [] } or { kind: 'template', braceDepth: 0 }
  const modeStack = [{ kind: 'code', parenKinds: [] }];
  let prevTokenType = 'punct'; // 'ident' | 'num' | 'close' | 'close-cond' | 'update' | 'punct'
  let prevWord = '';
  let atLineStart = true;

  const isIdentStart = (c) =>
    (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c === '$';
  const isIdentPart = (c) => isIdentStart(c) || (c >= '0' && c <= '9');

  const topMode = () => modeStack[modeStack.length - 1];

  const emitNewlineIfNeeded = () => {
    // Trim trailing horizontal spaces on the current line before emitting '\n'
    while (out.length > 0 && (out[out.length - 1] === ' ' || out[out.length - 1] === '\t')) {
      out = out.slice(0, -1);
    }
    if (out.length > 0 && out[out.length - 1] !== '\n') {
      out += '\n';
    }
    atLineStart = true;
  };

  while (i < len) {
    const mode = topMode();

    // Inside template literal raw text (not inside ${...})
    if (mode.kind === 'template') {
      const c = code[i];
      if (c === '\\' && i + 1 < len) {
        out += c + code[i + 1];
        i += 2;
        continue;
      }
      if (c === '$' && code[i + 1] === '{') {
        out += '${';
        i += 2;
        modeStack.push({ kind: 'code', parenKinds: [], inTemplateExpr: true, braceDepth: 0 });
        prevTokenType = 'punct';
        prevWord = '';
        atLineStart = false;
        continue;
      }
      if (c === '`') {
        out += '`';
        i++;
        modeStack.pop();
        prevTokenType = 'close';
        prevWord = '';
        atLineStart = false;
        continue;
      }
      out += c;
      i++;
      continue;
    }

    const ch = code[i];
    const next = code[i + 1];

    // Newline handling outside template literals
    if (ch === '\r') {
      i += next === '\n' ? 2 : 1;
      emitNewlineIfNeeded();
      continue;
    }
    if (ch === '\n') {
      i++;
      emitNewlineIfNeeded();
      continue;
    }

    // Skip leading horizontal indentation outside template literals
    if (atLineStart && (ch === ' ' || ch === '\t')) {
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && code[i] !== '\n' && code[i] !== '\r') i++;
      continue;
    }

    // Block comment (preserve license header /*! ... */, replace others with space/newline)
    if (ch === '/' && next === '*') {
      const keep = code[i + 2] === '!';
      const start = i;
      let hasNewline = false;
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n' || code[i] === '\r') hasNewline = true;
        i++;
      }
      i = Math.min(len, i + 2);
      if (keep) {
        out += code.slice(start, i);
        atLineStart = false;
      } else if (hasNewline) {
        emitNewlineIfNeeded();
      } else if (!atLineStart && out.length > 0 && !/\s/.test(out[out.length - 1])) {
        out += ' ';
      }
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        const c = code[i];
        out += c;
        i++;
        if (c === '\\' && i < len) {
          out += code[i];
          i++;
        } else if (c === quote) {
          break;
        }
      }
      prevTokenType = 'close';
      prevWord = '';
      atLineStart = false;
      continue;
    }

    // Start of template literal
    if (ch === '`') {
      out += '`';
      i++;
      modeStack.push({ kind: 'template' });
      atLineStart = false;
      continue;
    }

    // Regex literal check
    const regexAllowed =
      prevTokenType === 'punct' ||
      prevTokenType === 'close-cond' ||
      (prevTokenType === 'ident' && REGEX_AFTER_WORD.has(prevWord));
    if (ch === '/' && regexAllowed) {
      out += ch;
      i++;
      let inClass = false;
      while (i < len) {
        const c = code[i];
        out += c;
        i++;
        if (c === '\\' && i < len) {
          out += code[i];
          i++;
        } else if (c === '[') {
          inClass = true;
        } else if (c === ']') {
          inClass = false;
        } else if (c === '/' && !inClass) {
          while (i < len && /[a-z]/i.test(code[i])) {
            out += code[i];
            i++;
          }
          break;
        }
      }
      prevTokenType = 'close';
      prevWord = '';
      atLineStart = false;
      continue;
    }

    // Identifier
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(code[i])) i++;
      const word = code.slice(start, i);
      out += word;
      prevTokenType = 'ident';
      prevWord = word;
      atLineStart = false;
      continue;
    }

    // Number
    if (ch >= '0' && ch <= '9') {
      const start = i;
      i++;
      while (i < len && /[0-9a-fA-FxXoObBn._]/.test(code[i])) i++;
      out += code.slice(start, i);
      prevTokenType = 'num';
      prevWord = '';
      atLineStart = false;
      continue;
    }

    // Track ++ / -- so postfix increment followed by division isn't misread as regex
    if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
      out += ch + next;
      i += 2;
      prevTokenType = prevTokenType === 'ident' || prevTokenType === 'close' ? 'update' : 'punct';
      prevWord = '';
      atLineStart = false;
      continue;
    }

    // Track parentheses for if/while/for/with conditions
    if (ch === '(') {
      mode.parenKinds.push(prevTokenType === 'ident' && COND_PAREN_WORDS.has(prevWord));
      out += ch;
      i++;
      prevTokenType = 'punct';
      prevWord = '';
      atLineStart = false;
      continue;
    }
    if (ch === ')') {
      const isCond = mode.parenKinds.length > 0 ? mode.parenKinds.pop() : false;
      out += ch;
      i++;
      prevTokenType = isCond ? 'close-cond' : 'close';
      prevWord = '';
      atLineStart = false;
      continue;
    }

    // Track braces inside template ${ ... }
    if (mode.inTemplateExpr) {
      if (ch === '{') {
        mode.braceDepth++;
      } else if (ch === '}') {
        if (mode.braceDepth === 0) {
          out += '}';
          i++;
          modeStack.pop();
          continue;
        }
        mode.braceDepth--;
      }
    }

    out += ch;
    if (ch === ']') {
      prevTokenType = 'close';
      prevWord = '';
    } else if (ch !== ' ' && ch !== '\t') {
      prevTokenType = 'punct';
      prevWord = '';
    }
    atLineStart = false;
    i++;
  }

  while (out.length > 0 && (out[out.length - 1] === ' ' || out[out.length - 1] === '\t')) {
    out = out.slice(0, -1);
  }
  return out.endsWith('\n') ? out : out + '\n';
}

function composeIife({ offline = false } = {}) {
  const policySrc = stripImportsAndExports(readFileSync(path.join(SRC_DIR, 'policy.mjs'), 'utf8'))
    // Exclude large CLAUDE_MD markdown prose from browser payload.
    .replace(/export const CLAUDE_MD_START_MARKER[\s\S]*$|^const CLAUDE_MD_START_MARKER[\s\S]*$/m, '')
    .trim();
  const ipSrc = stripImportsAndExports(readFileSync(path.join(SRC_DIR, 'ip.mjs'), 'utf8'));
  const coreSrc = stripImportsAndExports(readFileSync(path.join(SRC_DIR, 'core.mjs'), 'utf8'));
  let browserSrc = stripImportsAndExports(readFileSync(path.join(SRC_DIR, 'browser.mjs'), 'utf8'));
  if (offline) {
    browserSrc = stripProbeBlocks(browserSrc);
  }

  const header = offline ? HEADER_OFFLINE : HEADER_FULL;
  const exposedApi = offline
    ? 'evaluateAccess, matchUserAgent, matchClientAddress, isAnthropicIp, isAnthropicAsn, renderNginx403, runSyncGuard, bootstrapGuard'
    : 'evaluateAccess, matchUserAgent, matchClientAddress, isAnthropicIp, isAnthropicAsn, renderNginx403, runSyncGuard, runAsyncIpProbe, bootstrapGuard';

  const body = [
    header + '(function (globalObj) {',
    "  'use strict';",
    '',
    policySrc,
    '',
    ipSrc,
    '',
    coreSrc,
    '',
    browserSrc,
    '',
    `  var api = Object.freeze({ version: POLICY_VERSION, offline: ${offline ? 'true' : 'false'}, ${exposedApi} });`,
    '  var existingDesc = Object.getOwnPropertyDescriptor(globalObj, "__antiClaudeGuard");',
    '  var alreadyInstalled = Boolean(existingDesc && existingDesc.configurable === false && existingDesc.value && existingDesc.value.version === POLICY_VERSION);',
    '  if (!alreadyInstalled && !existingDesc) {',
    '    try {',
    '      Object.defineProperty(globalObj, "__antiClaudeGuard", { value: api, writable: false, configurable: false });',
    '    } catch (_) {',
    '      try { globalObj.__antiClaudeGuard = api; } catch (_2) {}',
    '    }',
    '  }',
    '  if (!alreadyInstalled && globalObj && globalObj.document) {',
    '    bootstrapGuard(globalObj);',
    '  }',
    '})(typeof window !== "undefined" ? window : globalThis);',
    '',
  ].join('\n');

  if (offline) {
    // Hard invariant: offline bundle MUST contain zero network API tokens.
    const forbidden = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/;
    const match = forbidden.exec(body);
    if (match) {
      throw new Error(`Offline bundle leaked forbidden network symbol: ${match[0]}`);
    }
  }

  // Hard invariant: built bundles MUST NOT contain inline-HTML breakout sequences
  // so CSP sha256 hashes remain byte-exact for inline <script> embedding.
  for (const label of ['readable', 'minified']) {
    const candidate = label === 'readable' ? body : stripCommentsAndBlankLines(body);
    if (/<!--|<\/?script\b/i.test(candidate)) {
      throw new Error(`Built ${label} bundle contains unsafe HTML script sequence`);
    }
  }

  // Syntax validation via vm.Script (does not execute).
  new vm.Script(body, { filename: offline ? 'anti-claude.offline.js' : 'anti-claude.js' });

  const minBody = stripCommentsAndBlankLines(body);
  new vm.Script(minBody, { filename: offline ? 'anti-claude.offline.min.js' : 'anti-claude.min.js' });

  return { readable: body, minified: minBody };
}

function digestFile(content) {
  const buf = Buffer.from(content, 'utf8');
  const hex = createHash('sha256').update(buf).digest('hex');
  const b64 = createHash('sha256').update(buf).digest('base64');
  return {
    bytes: buf.length,
    sha256: hex,
    sri: `sha256-${b64}`,
    cspHash: `'sha256-${b64}'`,
  };
}

export function generateArtifacts() {
  const full = composeIife({ offline: false });
  const offline = composeIife({ offline: true });

  const files = {
    'dist/anti-claude.js': full.readable,
    'dist/anti-claude.min.js': full.minified,
    'dist/anti-claude.offline.js': offline.readable,
    'dist/anti-claude.offline.min.js': offline.minified,
    'templates/CLAUDE.md': CLAUDE_MD_BLOCK,
  };

  const integrity = {
    schemaVersion: 1,
    policyVersion: POLICY_VERSION,
    artifacts: {
      'anti-claude.js': digestFile(full.readable),
      'anti-claude.min.js': digestFile(full.minified),
      'anti-claude.offline.js': digestFile(offline.readable),
      'anti-claude.offline.min.js': digestFile(offline.minified),
    },
  };
  files['dist/anti-claude.integrity.json'] = JSON.stringify(integrity, null, 2) + '\n';

  return files;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const files = generateArtifacts();

  if (checkOnly) {
    let mismatches = 0;
    for (const [relPath, expected] of Object.entries(files)) {
      const absPath = path.join(ROOT, relPath);
      let actual = null;
      try {
        actual = readFileSync(absPath, 'utf8');
      } catch {
        actual = null;
      }
      if (actual !== expected) {
        console.error(`MISMATCH: ${relPath} is out of date. Run: node scripts/build.mjs`);
        mismatches++;
      }
    }
    if (mismatches > 0) process.exit(1);
    console.log('OK: all dist/ and templates/ artifacts match source byte-for-byte.');
    return;
  }

  mkdirSync(DIST_DIR, { recursive: true });
  mkdirSync(TEMPLATES_DIR, { recursive: true });
  for (const [relPath, content] of Object.entries(files)) {
    writeFileSync(path.join(ROOT, relPath), content, 'utf8');
  }
  const integrity = JSON.parse(files['dist/anti-claude.integrity.json']);
  console.log('Built embedded-anti-claude-script artifacts:');
  for (const [name, info] of Object.entries(integrity.artifacts)) {
    console.log(`  dist/${name}: ${info.bytes} bytes (${info.sri})`);
  }
}

function isDirectExecution(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(metaUrl);
  }
}

if (isDirectExecution(import.meta.url)) {
  main();
}
