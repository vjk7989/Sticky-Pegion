// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Replaces literal DM Sans / Space Mono font-family stacks with var(--sp-font-sans) / var(--sp-font-mono).
// Run from webapp/channels: node scripts/sweep_font_literals.mjs [--check] [dir]   (dir defaults to src)
/* eslint-disable no-console, no-process-exit */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const SOURCE_EXT = /\.(scss|css|ts|tsx|js|jsx|html)$/;
const TEST_FILE = /\.test\.[jt]sx?$|[\\/]__snapshots__[\\/]|[\\/]__mocks__[\\/]/;

const FAMILIES = {'dm sans': 'var(--sp-font-sans)', 'space mono': 'var(--sp-font-mono)'};

// The family a single stack entry names, if it is exactly DM Sans or Space Mono (any case, quoted or not).
function tokenFamily(token) {
    const m = (/^(?:(["'])(.*)\1|([^"']*))$/s).exec(token.trim());
    return m ? FAMILIES[(m[2] ?? m[3]).trim().toLowerCase()] : undefined;
}

// Splits a stack on commas outside quotes and parentheses.
function splitStack(value) {
    const parts = [];
    let quote = '';
    let depth = 0;
    let cur = '';
    for (const ch of value) {
        if (quote) {
            quote = ch === quote ? '' : quote;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === '(') {
            depth++;
        } else if (ch === ')') {
            depth--;
        } else if (ch === ',' && depth === 0) {
            parts.push(cur);
            cur = '';
            continue;
        }
        cur += ch;
    }
    parts.push(cur);
    return parts;
}

// The replacement token if the stack names DM Sans or Space Mono anywhere.
function stackToken(stackText) {
    for (const part of splitStack(stackText)) {
        const f = tokenFamily(part);
        if (f) {
            return f;
        }
    }
    return undefined;
}

// End index of a CSS declaration value that starts at i: ';', '}' or a backtick, or a newline not following a comma.
// Returns -1 when the value holds '{' (scss interpolation), which is never rewritten.
function valueEnd(text, i) {
    let quote = '';
    let depth = 0;
    let last = '';
    for (let j = i; j < text.length; j++) {
        const ch = text[j];
        if (ch === '\n') {
            quote = '';
            if (depth === 0 && last !== ',' && last !== '') {
                return j;
            }
        } else if (quote) {
            quote = ch === quote ? '' : quote;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === '(') {
            depth++;
        } else if (ch === ')') {
            depth--;
        } else if (ch === '{') {
            return -1;
        } else if (ch === ';' || ch === '}' || ch === '`') {
            return j;
        }
        if (!(/\s/).test(ch)) {
            last = ch;
        }
    }
    return text.length;
}

export function sweepText(text) {
    let out = '';
    let pos = 0;
    for (const m of text.matchAll(/(font-family|fontFamily)(\s*:\s*)/g)) {
        const start = m.index + m[0].length;
        if (start < pos) {
            continue;
        }
        if (m[1] === 'fontFamily') {
            // JS string value: fontFamily: '"DM Sans", sans-serif'
            const q = text[start];
            const close = '"\'`'.includes(q) ? text.indexOf(q, start + 1) : -1;
            const token = close > 0 && !text.slice(start, close).includes('\n') ? stackToken(text.slice(start + 1, close)) : undefined;
            if (token) {
                out += text.slice(pos, start + 1) + token;
                pos = close;
            }
            continue;
        }
        const end = valueEnd(text, start);
        if (end < 0) {
            continue;
        }
        const raw = text.slice(start, end);
        const [, value, important = '', space] = (/^([\s\S]*?)(\s*!important)?(\s*)$/i).exec(raw);
        const token = stackToken(value);
        if (token) {
            out += text.slice(pos, start) + token + important + space;
            pos = end;
        }
    }
    return out + text.slice(pos);
}

// Literals the sweep cannot rewrite (font shorthand, scss variables, custom properties): reported for manual work.
export function manualHits(text, file) {
    const hits = [];
    const stripped = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    const re = /(?<![\w-])(["']?)(?:DM Sans|Space Mono)\1(?=\s*(?:[,;}!]|$))/i;
    const isStyle = (/\.s?css$/).test(file);
    stripped.split('\n').forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '');
        if (re.test(code) && (isStyle || (/fontFamily\s*:/).test(code))) {
            hits.push(`${file}:${i + 1} (manual)`);
        }
    });
    return hits;
}

function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== 'node_modules') {
                walk(full, out);
            }
        } else if (SOURCE_EXT.test(entry.name) && !TEST_FILE.test(full)) {
            out.push(full);
        }
    }
    return out;
}

// Reads bytes losslessly: UTF-8 when the file round-trips, otherwise latin1 so other bytes are never replaced.
function readFile(file) {
    const buf = fs.readFileSync(file);
    const utf8 = buf.toString('utf8');
    return Buffer.from(utf8, 'utf8').equals(buf) ? {text: utf8, enc: 'utf8'} : {text: buf.toString('latin1'), enc: 'latin1'};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const check = process.argv.includes('--check');
    const dir = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'src');
    const dirty = [];
    const manual = [];
    for (const file of walk(dir)) {
        const {text, enc} = readFile(file);
        const next = sweepText(text);
        if (next !== text) {
            dirty.push(file);
            if (!check) {
                fs.writeFileSync(file, next, enc);
            }
        }
        manual.push(...manualHits(next, file));
    }
    if (manual.length) {
        console.error(`DM Sans / Space Mono literals the sweep cannot rewrite:\n${manual.join('\n')}`);
    }
    if (check && (dirty.length || manual.length)) {
        if (dirty.length) {
            console.error(`Literal DM Sans / Space Mono stacks remain in:\n${dirty.join('\n')}\nRun node scripts/sweep_font_literals.mjs`);
        }
        process.exit(1);
    }
    console.log(`${check ? 'would change' : 'changed'} ${dirty.length} file(s)`);
}
