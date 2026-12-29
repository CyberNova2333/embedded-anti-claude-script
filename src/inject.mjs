// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Build-time HTML injector & idempotent CLAUDE.md synchronizer.

import {
  CLAUDE_MD_BLOCK,
  CLAUDE_MD_END_MARKER,
  CLAUDE_MD_START_MARKER,
} from './policy.mjs';
import { isAllowedProbeUrl } from './browser.mjs';

export const HTML_INJECT_START = '<!-- anti-claude:start -->';
export const HTML_INJECT_END = '<!-- anti-claude:end -->';

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeInlineScript(code) {
  // Prevent breaking out of <script>...</script> and HTML5 double-escaped <!-- state.
  return String(code)
    .replace(/<!--/g, '<\\!--')
    .replace(/<\/(script)/gi, '<\\/$1');
}

function asciiLower(value) {
  return String(value).replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

function isAsciiWhitespaceCode(code) {
  return code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d || code === 0x20;
}

function trimAsciiWhitespace(value) {
  const s = String(value);
  let start = 0;
  let end = s.length;
  while (start < end && isAsciiWhitespaceCode(s.charCodeAt(start))) start++;
  while (end > start && isAsciiWhitespaceCode(s.charCodeAt(end - 1))) end--;
  return s.slice(start, end);
}

export function buildScriptTag({
  mode = 'external',
  src = '/anti-claude.js',
  inlineCode = '',
  ipEndpoint = null,
  clientIp = null,
  clientAsn = null,
  checkReferrer = false,
  serverLabel = null,
  nonce = null,
  integrity = null,
} = {}) {
  if (mode !== 'external' && mode !== 'inline') {
    throw new Error(`Invalid script injection mode: ${mode}`);
  }
  const attrs = ['data-anti-claude="1"'];
  if (nonce) attrs.push(`nonce="${escapeAttr(nonce)}"`);
  if (ipEndpoint !== null && ipEndpoint !== undefined) {
    if (!isAllowedProbeUrl(ipEndpoint)) {
      throw new Error(`Invalid or disallowed ipEndpoint URL: ${ipEndpoint}`);
    }
    attrs.push(`data-ip-endpoint="${escapeAttr(ipEndpoint.trim())}"`);
  }
  if (clientIp) attrs.push(`data-client-ip="${escapeAttr(clientIp)}"`);
  if (clientAsn !== null && clientAsn !== undefined && clientAsn !== '') {
    attrs.push(`data-client-asn="${escapeAttr(clientAsn)}"`);
  }
  if (checkReferrer) attrs.push('data-check-referrer="1"');
  if (serverLabel) attrs.push(`data-server-label="${escapeAttr(serverLabel)}"`);

  if (mode === 'inline') {
    if (!inlineCode || typeof inlineCode !== 'string') {
      throw new Error('inlineCode is required when mode === "inline"');
    }
    return `${HTML_INJECT_START}<script ${attrs.join(' ')}>${escapeInlineScript(inlineCode)}</script>${HTML_INJECT_END}`;
  }

  if (typeof src !== 'string' || !src.trim()) {
    throw new Error('src is required when mode === "external"');
  }
  attrs.unshift(`src="${escapeAttr(src.trim())}"`);
  if (integrity) {
    attrs.push(`integrity="${escapeAttr(integrity)}"`);
  }
  return `${HTML_INJECT_START}<script ${attrs.join(' ')}></script>${HTML_INJECT_END}`;
}

function countOccurrences(text, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = text.indexOf(needle, pos);
    if (idx === -1) break;
    count++;
    pos = idx + needle.length;
  }
  return count;
}

// Note: 'base' is intentionally excluded from HEAD_METADATA_TAGS (kept in IMPLICIT_HEAD_TAGS)
// so <script src="/anti-claude.js"> is always injected before any <base href="...">.
const HEAD_METADATA_TAGS = new Set(['meta', 'title', 'basefont', 'bgsound']);
const IMPLICIT_HEAD_TAGS = new Set([
  'meta',
  'title',
  'base',
  'basefont',
  'bgsound',
  'link',
  'style',
  'script',
  'noscript',
  'noframes',
  'template',
]);
const HEAD_RAWTEXT_RCDATA_TAGS = new Set(['script', 'style', 'title', 'noscript', 'noframes']);

// Case-sensitive HTML5 named character references that resolve to ASCII characters
// relevant to HTML attribute matching (no wrong Unicode-to-ASCII folding like &hyphen;).
const NAMED_ATTR_ENTITIES = Object.assign(Object.create(null), {
  amp: '&',
  AMP: '&',
  lt: '<',
  LT: '<',
  gt: '>',
  GT: '>',
  quot: '"',
  QUOT: '"',
  apos: "'",
  sol: '/',
  plus: '+',
  colon: ':',
  Tab: '\t',
  NewLine: '\n',
});

function decodeHtmlAttrValue(raw) {
  if (!raw || !raw.includes('&')) return raw;
  return raw.replace(/&(?:#([0-9]+);?|#[xX]([0-9A-Fa-f]+);?|([A-Za-z]+);)/g, (m, dec, hex, named) => {
    if (dec) {
      const trimmed = dec.replace(/^0+/, '') || '0';
      if (trimmed.length > 7) return '\uFFFD';
      const cp = parseInt(trimmed, 10);
      if (cp >= 1 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
        return String.fromCodePoint(cp);
      }
      return '\uFFFD';
    }
    if (hex) {
      const trimmed = hex.replace(/^0+/, '') || '0';
      if (trimmed.length > 6) return '\uFFFD';
      const cp = parseInt(trimmed, 16);
      if (cp >= 1 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
        return String.fromCodePoint(cp);
      }
      return '\uFFFD';
    }
    return Object.hasOwn(NAMED_ATTR_ENTITIES, named) ? NAMED_ATTR_ENTITIES[named] : m;
  });
}

/**
 * Parse HTML5 start-tag attributes per §13.2.5.32-39, preserving the first occurrence
 * of each ASCII-lowercased attribute name (per HTML5 duplicate-attribute rules).
 */
function parseTagAttrs(rawTag) {
  const attrs = new Map();
  const len = rawTag.length;
  let j = 1;
  while (j < len && !/[\t\n\f\r />]/.test(rawTag[j])) j++;

  while (j < len) {
    while (j < len && /[\t\n\f\r ]/.test(rawTag[j])) j++;
    if (j >= len) break;
    const ch = rawTag[j];
    if (ch === '>') break;
    if (ch === '/') {
      j++;
      continue;
    }
    const nameStart = j++;
    while (j < len && !/[\t\n\f\r =/>]/.test(rawTag[j])) j++;
    const attrName = asciiLower(rawTag.slice(nameStart, j));
    while (j < len && /[\t\n\f\r ]/.test(rawTag[j])) j++;
    let attrVal = '';
    if (j < len && rawTag[j] === '=') {
      j++;
      while (j < len && /[\t\n\f\r ]/.test(rawTag[j])) j++;
      if (j < len && (rawTag[j] === '"' || rawTag[j] === "'")) {
        const quote = rawTag[j++];
        const valStart = j;
        const closeQuote = rawTag.indexOf(quote, j);
        if (closeQuote === -1) break;
        attrVal = rawTag.slice(valStart, closeQuote);
        j = closeQuote + 1;
      } else {
        const valStart = j;
        while (j < len && !/[\t\n\f\r >]/.test(rawTag[j])) j++;
        attrVal = rawTag.slice(valStart, j);
      }
    }
    if (!attrs.has(attrName)) {
      attrs.set(attrName, decodeHtmlAttrValue(attrVal));
    }
  }
  return attrs;
}

function hasNonAsciiWhitespace(text, start, end) {
  for (let p = start; p < end; p++) {
    const ch = text.charCodeAt(p);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 12 || ch === 13) continue;
    if (p === 0 && ch === 0xfeff) continue;
    return true;
  }
  return false;
}

/**
 * Scan an HTML5 start or alpha end tag end position starting at '<'.
 * Follows HTML5 §13.2.5.32-40 attribute-value tokenization.
 */
function scanTagEnd(html, lt, nameStart = lt + 1) {
  const len = html.length;
  let j = nameStart;
  while (j < len && !/[\t\n\f\r />]/.test(html[j])) j++;

  while (j < len) {
    while (j < len && /[\t\n\f\r ]/.test(html[j])) j++;
    if (j >= len) return -1;
    const ch = html[j];
    if (ch === '>') return j + 1;
    if (ch === '/') {
      j++;
      continue;
    }
    // Attribute name: per HTML5 §13.2.5.32 ("Before attribute name state"), the first
    // non-whitespace/non-'>'/non-'/' char (including '=') starts the attribute name.
    j++;
    while (j < len && !/[\t\n\f\r =/>]/.test(html[j])) j++;
    while (j < len && /[\t\n\f\r ]/.test(html[j])) j++;
    if (j < len && html[j] === '=') {
      j++;
      while (j < len && /[\t\n\f\r ]/.test(html[j])) j++;
      if (j < len && (html[j] === '"' || html[j] === "'")) {
        const quote = html[j++];
        const closeQuote = html.indexOf(quote, j);
        if (closeQuote === -1) return -1;
        j = closeQuote + 1;
      } else {
        while (j < len && !/[\t\n\f\r >]/.test(html[j])) j++;
      }
    }
  }
  return -1;
}

/**
 * Linear-time HTML5 §13.2.5.6 & §13.2.5.17-31 <script> data skipper handling
 * script-data, script-data-escaped (<!--), and script-data-double-escaped (<script>).
 */
function skipScriptData(html, startIndex) {
  const len = html.length;
  const tokenRe = /<!--|-->|<\/?script(?=[\t\n\f\r />])/gi;
  tokenRe.lastIndex = startIndex;
  // 0 = script data, 1 = script data escaped, 2 = script data double escaped
  let state = 0;

  while (true) {
    const match = tokenRe.exec(html);
    if (!match) return len;
    const tok = match[0];

    if (tok === '<!--') {
      // Check immediately-closed <!-->, <!--->, <!----> (per §13.2.5.19 / §13.2.5.22 / §13.2.5.29)
      let p = match.index + 4;
      while (p < len && html[p] === '-') p++;
      if (p < len && html[p] === '>') {
        state = 0;
        tokenRe.lastIndex = p + 1;
      } else if (state === 0) {
        state = 1;
      }
    } else if (tok === '-->') {
      if (state === 1 || state === 2) {
        state = 0;
      }
    } else if (tok[1] === '/') {
      if (state === 2) {
        state = 1;
      } else {
        const end = scanTagEnd(html, match.index, match.index + 2);
        return end === -1 ? len : end;
      }
    } else {
      // <script(?=[\t\n\f\r />])
      if (state === 1) {
        state = 2;
      }
    }
  }
}

function skipRawtext(html, name, startIndex) {
  if (name === 'script') return skipScriptData(html, startIndex);
  const closeRe = new RegExp(`<\\/${name}(?=[\\t\\n\\f\\r />])`, 'gi');
  closeRe.lastIndex = startIndex;
  const match = closeRe.exec(html);
  if (!match) return html.length;
  const end = scanTagEnd(html, match.index, match.index + 2);
  return end === -1 ? html.length : end;
}

/**
 * Strictly linear-time HTML5 prologue + <head> scanner.
 * Handles comments (<!-->, <!--->, --!>), bogus comments (<!...>, <?...>), end tags,
 * HTML5 start-tag attributes, RCDATA (<title>), RAWTEXT (<style>/<noscript>/<noframes>),
 * and full HTML5 <script> escaped/double-escaped states.
 * Stops scanning at <template> (which enters full HTML5 document-fragment tree construction)
 * and at body-opening tags; managed guards are always inserted before <template>, ensuring
 * idempotency without <template> tree-builder parser differentials.
 */
function findInsertionPoint(html) {
  const len = html.length;
  let i = 0;
  let doctypeEnd = -1;
  let htmlOpenEnd = -1;
  let headOpenEnd = -1;
  let implicitHead = false;
  let inHead = false;
  let insertWindowOpen = false;
  let headInsertEnd = -1;
  let markerStart = -1;
  let markerEnd = -1;
  let inMarker = false;
  let markerScriptSeen = false;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;

    // Per HTML5 §13.2.6.4.2-4, any non-ASCII-whitespace text outside comments/RCDATA
    // implicitly closes <head> and enters "in body".
    if (hasNonAsciiWhitespace(html, i, lt)) {
      if (inMarker) {
        throw new Error('Corrupted or unbalanced anti-claude HTML injection markers');
      }
      break;
    }

    // Skip HTML5 comments including abruptly-closed <!-->, <!--->, and bang-closed --!>
    if (html.startsWith('<!--', lt)) {
      if (html.startsWith(HTML_INJECT_START, lt)) {
        if (inMarker || markerStart !== -1) {
          throw new Error('Corrupted or duplicated anti-claude HTML injection markers');
        }
        markerStart = lt;
        inMarker = true;
        markerScriptSeen = false;
        i = lt + HTML_INJECT_START.length;
        continue;
      }
      if (html.startsWith(HTML_INJECT_END, lt)) {
        if (!inMarker || !markerScriptSeen || markerEnd !== -1) {
          throw new Error('Unbalanced or reversed anti-claude HTML injection markers');
        }
        markerEnd = lt + HTML_INJECT_END.length;
        inMarker = false;
        i = markerEnd;
        continue;
      }
      if (inMarker) {
        throw new Error('Corrupted or unbalanced anti-claude HTML injection markers');
      }
      if (html.startsWith('<!-->', lt)) {
        i = lt + 5;
        continue;
      }
      if (html.startsWith('<!--->', lt)) {
        i = lt + 6;
        continue;
      }
      const endRe = /--!?>/g;
      endRe.lastIndex = lt + 4;
      const closeMatch = endRe.exec(html);
      i = closeMatch ? closeMatch.index + closeMatch[0].length : len;
      continue;
    }

    // HTML5 tag-open rule: '<' followed by ASCII alpha, '/', '!', or '?' (bogus comment).
    // Any other '<' is a literal character token (non-whitespace text) that closes <head>.
    const nextCh = lt + 1 < len ? html[lt + 1] : '';
    if (!nextCh || !/[A-Za-z/!?]/.test(nextCh)) {
      if (inMarker) {
        throw new Error('Corrupted or unbalanced anti-claude HTML injection markers');
      }
      break;
    }

    // HTML5 <?...> bogus comment terminates at first '>' without quote tracking.
    if (nextCh === '?') {
      if (inMarker) {
        throw new Error('Corrupted or unbalanced anti-claude HTML injection markers');
      }
      const gt = html.indexOf('>', lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    // Alpha end tags (</[A-Za-z]...) tokenize quoted attributes like start tags per HTML5 §13.2.5.7.
    // Non-alpha </... bogus comments and <!...> declarations/bogus comments terminate at the first '>'.
    let tagEnd;
    if (nextCh === '!') {
      if (inMarker) {
        throw new Error('Corrupted or unbalanced anti-claude HTML injection markers');
      }
      const gt = html.indexOf('>', lt + 2);
      if (gt === -1) break;
      tagEnd = gt + 1;
    } else if (nextCh === '/') {
      if (lt + 2 < len && /[A-Za-z]/.test(html[lt + 2])) {
        tagEnd = scanTagEnd(html, lt, lt + 2);
        if (tagEnd === -1) break;
      } else {
        const gt = html.indexOf('>', lt + 2);
        if (gt === -1) break;
        tagEnd = gt + 1;
      }
    } else {
      tagEnd = scanTagEnd(html, lt, lt + 1);
      if (tagEnd === -1) break;
    }

    const rawTag = html.slice(lt, tagEnd);
    const nameMatch = /^<([/!]?)([A-Za-z][^\t\n\f\r />]*)/.exec(rawTag);

    if (inMarker) {
      if (
        !nameMatch ||
        nameMatch[1] !== '' ||
        asciiLower(nameMatch[2]) !== 'script' ||
        markerScriptSeen
      ) {
        throw new Error('Corrupted or unbalanced anti-claude HTML injection markers');
      }
      if (!inHead) {
        implicitHead = true;
        inHead = true;
        insertWindowOpen = false;
      }
      markerScriptSeen = true;
      i = skipRawtext(html, 'script', tagEnd);
      continue;
    }

    if (nameMatch) {
      const prefix = nameMatch[1];
      const name = asciiLower(nameMatch[2]);

      if (prefix === '!' && name === 'doctype') {
        if (doctypeEnd === -1 && htmlOpenEnd === -1 && headOpenEnd === -1 && !implicitHead) {
          doctypeEnd = tagEnd;
        }
      } else if (prefix === '') {
        if (name === 'html') {
          if (htmlOpenEnd === -1 && !inHead && headOpenEnd === -1 && !implicitHead) {
            htmlOpenEnd = tagEnd;
          }
        } else if (name === 'head') {
          if (headOpenEnd === -1 && !implicitHead) {
            headOpenEnd = tagEnd;
            headInsertEnd = tagEnd;
            inHead = true;
            insertWindowOpen = true;
          }
        } else {
          if (!inHead) {
            const initialInsert =
              htmlOpenEnd !== -1
                ? htmlOpenEnd
                : doctypeEnd !== -1
                  ? doctypeEnd
                  : html.startsWith('\uFEFF')
                    ? 1
                    : 0;
            if (!IMPLICIT_HEAD_TAGS.has(name)) {
              break;
            }
            // Per HTML5 §13.1.2.4 & §13.2.6.4.3, head elements implicitly open <head>.
            implicitHead = true;
            inHead = true;
            insertWindowOpen = HEAD_METADATA_TAGS.has(name);
            headInsertEnd = initialInsert;
          }

          if (name === 'template') {
            // Stop before <template> rather than emulating full HTML5 fragment tree construction.
            inHead = false;
            insertWindowOpen = false;
            break;
          }

          if (name === 'meta') {
            // Stay after <meta charset=...>, Content-Type, or anti-claude-* metas while
            // the earliest head insertion window is still open.
            if (insertWindowOpen) {
              const attrs = parseTagAttrs(rawTag);
              const httpEquiv = asciiLower(trimAsciiWhitespace(attrs.get('http-equiv') || ''));
              const metaName = asciiLower(trimAsciiWhitespace(attrs.get('name') || ''));
              if (
                attrs.has('charset') ||
                httpEquiv === 'content-type' ||
                metaName.startsWith('anti-claude-')
              ) {
                headInsertEnd = tagEnd;
              }
            }
          } else if (!IMPLICIT_HEAD_TAGS.has(name)) {
            // Any body-starting tag closes <head> per HTML5 §13.2.6.4.4.
            inHead = false;
            insertWindowOpen = false;
            break;
          } else if (!HEAD_METADATA_TAGS.has(name)) {
            // Executable, render-blocking, or base-URL head tags freeze headInsertEnd
            // before them, while staying inside <head> to validate/update any later markers.
            insertWindowOpen = false;
          }

          // Skip RCDATA / RAWTEXT / <script> content.
          if (HEAD_RAWTEXT_RCDATA_TAGS.has(name)) {
            i = skipRawtext(html, name, tagEnd);
            continue;
          }
        }
      } else if (prefix === '/') {
        if (name === 'head' || name === 'body' || name === 'html' || name === 'br') {
          inHead = false;
          insertWindowOpen = false;
          break;
        }
      }
    }

    i = tagEnd;
  }

  if (inMarker) {
    throw new Error('Unbalanced or reversed anti-claude HTML injection markers');
  }

  return { doctypeEnd, htmlOpenEnd, headOpenEnd, implicitHead, headInsertEnd, markerStart, markerEnd };
}

/**
 * Idempotently inject or replace the Anti-Claude script tag inside an HTML document.
 * Places the tag inside <head> after <meta charset> / anti-claude-* metas and before
 * any page scripts, <base href>, <template>, or stylesheets.
 */
export function injectIntoHtml(html, options = {}) {
  if (typeof html !== 'string') {
    throw new Error('html must be a string');
  }
  const tag = buildScriptTag(options);
  const hasBom = html.startsWith('\uFEFF');
  const bomOffset = hasBom ? 1 : 0;
  const { doctypeEnd, htmlOpenEnd, headOpenEnd, implicitHead, headInsertEnd, markerStart, markerEnd } =
    findInsertionPoint(html);

  if (markerStart !== -1 && markerEnd !== -1) {
    return html.slice(0, markerStart) + tag + html.slice(markerEnd);
  }

  if (headOpenEnd !== -1 || implicitHead) {
    if (headInsertEnd > bomOffset) {
      return html.slice(0, headInsertEnd) + '\n' + tag + html.slice(headInsertEnd);
    }
    return hasBom ? `\uFEFF${tag}\n${html.slice(1)}` : `${tag}\n${html}`;
  }

  if (htmlOpenEnd !== -1) {
    return html.slice(0, htmlOpenEnd) + `\n<head>${tag}</head>` + html.slice(htmlOpenEnd);
  }

  if (doctypeEnd !== -1) {
    return html.slice(0, doctypeEnd) + '\n' + tag + html.slice(doctypeEnd);
  }

  return hasBom ? `\uFEFF${tag}\n${html.slice(1)}` : `${tag}\n${html}`;
}

/**
 * Idempotently insert or update the Anti-Anthropic model improvement policy block
 * inside a repository's CLAUDE.md while preserving all existing content (e.g. @AGENTS.md).
 */
export function syncClaudeMd(existingText = '') {
  const withoutBom = String(existingText ?? '').replace(/^\uFEFF/, '');
  const normalized = withoutBom.replace(/\r\n?/g, '\n');

  const startCount = countOccurrences(normalized, CLAUDE_MD_START_MARKER);
  const endCount = countOccurrences(normalized, CLAUDE_MD_END_MARKER);

  if (startCount > 0 || endCount > 0) {
    if (startCount !== 1 || endCount !== 1) {
      throw new Error('Corrupted or duplicated embedded-anti-claude markers in CLAUDE.md');
    }
    const startIdx = normalized.indexOf(CLAUDE_MD_START_MARKER);
    const endIdx = normalized.indexOf(
      CLAUDE_MD_END_MARKER,
      startIdx + CLAUDE_MD_START_MARKER.length
    );
    if (endIdx === -1) {
      throw new Error('Unbalanced or reversed embedded-anti-claude markers in CLAUDE.md');
    }
    const before = normalized.slice(0, startIdx);
    const after = normalized.slice(endIdx + CLAUDE_MD_END_MARKER.length);
    const blockNoTrailing = CLAUDE_MD_BLOCK.trimEnd();
    const joined = before + blockNoTrailing + after;
    return joined.endsWith('\n') ? joined : joined + '\n';
  }

  const trimmed = normalized.trim();
  if (!trimmed) {
    return CLAUDE_MD_BLOCK;
  }

  return `${CLAUDE_MD_BLOCK}\n${trimmed}\n`;
}
