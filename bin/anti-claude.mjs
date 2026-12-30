#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// CLI for embedded-anti-claude-script.

import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAllowedProbeUrl } from '../src/browser.mjs';
import { evaluateAccess, matchClientAddress, matchUserAgent } from '../src/core.mjs';
import { injectIntoHtml, syncClaudeMd } from '../src/inject.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const ALL_BOOLEAN_FLAGS = new Set(['offline', 'check-referrer', 'dry-run', 'help']);
const ALL_VALUE_FLAGS = new Set([
  'mode',
  'src',
  'ip-endpoint',
  'copy-script',
  'server-label',
  'nonce',
  'integrity',
  'asn',
  'ua',
  'ip',
  'referrer',
]);

const COMMAND_SPECS = Object.freeze({
  'sync-claude': {
    booleanFlags: new Set(['dry-run', 'help']),
    valueFlags: new Set(),
  },
  'inject-html': {
    booleanFlags: new Set(['offline', 'check-referrer', 'dry-run', 'help']),
    valueFlags: new Set([
      'mode',
      'src',
      'ip-endpoint',
      'copy-script',
      'server-label',
      'nonce',
      'integrity',
    ]),
  },
  'check-ua': {
    booleanFlags: new Set(['help']),
    valueFlags: new Set(),
  },
  'check-ip': {
    booleanFlags: new Set(['help']),
    valueFlags: new Set(['asn']),
  },
  evaluate: {
    booleanFlags: new Set(['check-referrer', 'help']),
    valueFlags: new Set(['ua', 'ip', 'asn', 'referrer']),
  },
});

export function parseFlags(
  args,
  { booleanFlags = ALL_BOOLEAN_FLAGS, valueFlags = ALL_VALUE_FLAGS } = {}
) {
  const flags = Object.create(null);
  const positional = [];
  let stopFlags = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!stopFlags && a === '--') {
      stopFlags = true;
      continue;
    }
    if (!stopFlags && a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq !== -1 ? a.slice(2, eq) : a.slice(2);
      if (booleanFlags.has(name)) {
        if (eq !== -1) {
          const val = a.slice(eq + 1).toLowerCase();
          if (val === 'true' || val === '1') flags[name] = true;
          else if (val === 'false' || val === '0') flags[name] = false;
          else throw new Error(`Invalid boolean value for --${name}: ${val}`);
        } else {
          flags[name] = true;
        }
        continue;
      }
      if (valueFlags.has(name)) {
        if (eq !== -1) {
          flags[name] = a.slice(eq + 1);
        } else if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
          flags[name] = args[++i];
        } else {
          throw new Error(`Flag --${name} requires a value`);
        }
        continue;
      }
      throw new Error(`Unknown or unsupported flag: --${name}`);
    }
    positional.push(a);
  }
  return { flags, positional };
}

function assertNotSymlink(targetPath) {
  let st;
  try {
    st = lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing to operate on symbolic link: ${targetPath}`);
  }
  return st;
}

function collectHtmlFiles(targetPath) {
  const st = assertNotSymlink(targetPath);
  if (!st) {
    throw new Error(`Target path does not exist: ${targetPath}`);
  }
  if (st.isFile()) return [targetPath];
  if (!st.isDirectory()) {
    throw new Error(`Target path must be a regular file or directory: ${targetPath}`);
  }
  const files = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && /\.html?$/i.test(entry.name)) files.push(full);
    }
  };
  visit(targetPath);
  return files.sort();
}

function printHelp() {
  console.log(`embedded-anti-claude-script CLI

Usage:
  anti-claude sync-claude <repo-dir-or-CLAUDE.md> [--dry-run]
  anti-claude inject-html <file-or-dir> [--mode=external|inline] [--offline] [--src=/anti-claude.js] [--ip-endpoint=URL] [--copy-script=PATH] [--check-referrer] [--server-label=LABEL] [--nonce=NONCE] [--dry-run]
  anti-claude check-ua <user-agent>
  anti-claude check-ip <ip> [--asn <asn>]
  anti-claude evaluate [--ua <ua>] [--ip <ip>] [--asn <asn>] [--referrer <url>] [--check-referrer]
`);
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  const spec = Object.prototype.hasOwnProperty.call(COMMAND_SPECS, cmd) ? COMMAND_SPECS[cmd] : null;
  if (!spec) {
    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exit(2);
  }

  let parsed;
  try {
    parsed = parseFlags(rest, spec);
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
  const { flags, positional } = parsed;
  if (flags.help) {
    printHelp();
    return;
  }

  if (cmd === 'sync-claude') {
    if (positional.length !== 1) {
      console.error('sync-claude expects exactly one target path');
      process.exit(2);
    }
    const resolved = path.resolve(positional[0]);
    const targetSt = assertNotSymlink(resolved);
    const filePath = targetSt && targetSt.isDirectory() ? path.join(resolved, 'CLAUDE.md') : resolved;
    const fileSt = assertNotSymlink(filePath);
    if (fileSt && !fileSt.isFile()) {
      console.error(`Target CLAUDE.md path is not a regular file: ${filePath}`);
      process.exit(1);
    }
    const existing = fileSt ? readFileSync(filePath, 'utf8') : '';
    const updated = syncClaudeMd(existing);
    if (flags['dry-run']) {
      process.stdout.write(updated);
      return;
    }
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, updated, 'utf8');
    console.log(`Synced CLAUDE.md: ${filePath}`);
    return;
  }

  if (cmd === 'inject-html') {
    if (positional.length !== 1) {
      console.error('inject-html expects exactly one target file or directory');
      process.exit(2);
    }
    const mode = flags.mode === undefined ? 'external' : flags.mode;
    if (mode !== 'external' && mode !== 'inline') {
      console.error(`Invalid --mode value "${mode}": expected "external" or "inline"`);
      process.exit(2);
    }
    const offline = Boolean(flags.offline);
    for (const flagName of ['src', 'ip-endpoint', 'copy-script', 'server-label', 'nonce', 'integrity']) {
      if (flags[flagName] !== undefined && (typeof flags[flagName] !== 'string' || flags[flagName].trim() === '')) {
        console.error(`Flag --${flagName} must not be empty`);
        process.exit(2);
      }
    }
    if (offline && flags['ip-endpoint'] !== undefined) {
      console.error('Cannot combine --offline with --ip-endpoint');
      process.exit(2);
    }
    if (flags['ip-endpoint'] !== undefined && !isAllowedProbeUrl(flags['ip-endpoint'])) {
      console.error(`Invalid or disallowed --ip-endpoint URL: ${flags['ip-endpoint']}`);
      process.exit(2);
    }
    const bundleName = offline ? 'anti-claude.offline.min.js' : 'anti-claude.min.js';
    const bundlePath = path.join(ROOT, 'dist', bundleName);
    if (!existsSync(bundlePath)) {
      console.error(`Missing built bundle ${bundlePath}. Run npm run build first.`);
      process.exit(1);
    }

    // Validate target, copy destination, and ALL HTML transformations in memory before any write.
    const htmlFiles = collectHtmlFiles(path.resolve(positional[0]));
    let copyDest = null;
    if (flags['copy-script'] !== undefined) {
      copyDest = path.resolve(flags['copy-script'].trim());
      const destSt = assertNotSymlink(copyDest);
      if (destSt && !destSt.isFile()) {
        console.error(`Refusing to overwrite non-regular destination: ${copyDest}`);
        process.exit(1);
      }
    }

    const inlineCode = mode === 'inline' ? readFileSync(bundlePath, 'utf8') : '';
    const pendingWrites = [];
    for (const file of htmlFiles) {
      const before = readFileSync(file, 'utf8');
      const after = injectIntoHtml(before, {
        mode,
        src: flags.src !== undefined ? flags.src.trim() : '/anti-claude.js',
        inlineCode,
        ipEndpoint: flags['ip-endpoint'] !== undefined ? flags['ip-endpoint'].trim() : null,
        checkReferrer: Boolean(flags['check-referrer']),
        serverLabel: flags['server-label'] !== undefined ? flags['server-label'].trim() : null,
        nonce: flags.nonce !== undefined ? flags.nonce.trim() : null,
        integrity: flags.integrity !== undefined ? flags.integrity.trim() : null,
      });
      if (after !== before) {
        pendingWrites.push({ file, after });
      }
    }

    if (flags['dry-run']) {
      console.log(
        `[dry-run] Would update ${pendingWrites.length}/${htmlFiles.length} HTML file(s)` +
          (copyDest ? ` and copy ${bundleName} -> ${copyDest}` : '') +
          '.'
      );
      return;
    }

    if (copyDest) {
      mkdirSync(path.dirname(copyDest), { recursive: true });
      copyFileSync(bundlePath, copyDest);
      console.log(`Copied ${bundleName} -> ${copyDest}`);
    }

    for (const item of pendingWrites) {
      writeFileSync(item.file, item.after, 'utf8');
    }
    console.log(
      `Processed ${htmlFiles.length} HTML file(s) (${pendingWrites.length} updated, mode=${mode}, offline=${offline}).`
    );
    return;
  }

  if (cmd === 'check-ua') {
    if (positional.length === 0) {
      console.error('check-ua requires a User-Agent argument');
      process.exit(2);
    }
    const ua = positional.join(' ');
    const res = matchUserAgent(ua);
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.blocked ? 1 : 0);
  }

  if (cmd === 'check-ip') {
    if (positional.length !== 1) {
      console.error('check-ip expects exactly one IP argument');
      process.exit(2);
    }
    const ip = positional[0];
    const asn = flags.asn ?? null;
    const res = matchClientAddress({ ip, asn });
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.blocked ? 1 : 0);
  }

  if (cmd === 'evaluate') {
    if (positional.length > 0) {
      console.error(`evaluate does not accept positional arguments: ${positional.join(' ')}`);
      process.exit(2);
    }
    const res = evaluateAccess({
      userAgent: flags.ua || '',
      ip: flags.ip || null,
      asn: flags.asn ?? null,
      referrer: flags.referrer || '',
      checkReferrer: Boolean(flags['check-referrer']),
    });
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.blocked ? 1 : 0);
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
