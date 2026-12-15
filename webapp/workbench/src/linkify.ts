// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Same shape as the server: 2-5 capital letters, a dash, a number without leading zero (max 18 digits),
// not glued to a letter, digit, underscore or dash on either side.
export const ISSUE_KEY_RE = /(?<![\p{L}\p{N}_-])[A-Z]{2,5}-[1-9][0-9]{0,17}(?![\p{L}\p{N}_-])/u;

// Spans that are never rewritten, tried before the key pattern at each position. Every span is bounded
// (length cap, no newline, no re-opening bracket) so unclosed openers cannot make the scan quadratic.
const PROTECTED = [
    '(`+)[\\s\\S]{0,2000}?\\1', // inline code
    '!?\\[(?:[^\\[\\]\\n]|\\[[^\\[\\]\\n]{0,300}\\]){0,300}\\](?:\\([^)\\n]{0,2000}\\)|\\[[^\\[\\]\\n]{0,300}\\])?', // links, images, anything inside [..] (one nesting level)
    '<[^<>\\s]{1,2000}>', // autolinks
    '(?:[hH][tT][tT][pP][sS]?:\\/\\/|[wW][wW][wW]\\.)[^\\s<>]*', // bare URLs
    '(?<![\\w.-])[\\w-]+(?:\\.[\\w-]+)*\\.[A-Za-z]{2,}\\/[^\\s<>]*', // schemeless URLs: domain.tld/path
    '@[\\w.-]+', // @mentions
];
const SPAN_RE = new RegExp(`${PROTECTED.join('|')}|(?<key>${ISSUE_KEY_RE.source})`, 'gu');
const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const INDENTED_RE = /^(?: {4}|\t)/;

export function linkifyIssueKeys(message: string, identifiers: Set<string>, teamName: string): string {
    const base = `/${encodeURIComponent(teamName)}/tracker?issue=`;
    const rewrite = (text: string) => text.replace(SPAN_RE, (...args) => {
        const groups = args[args.length - 1] as {key?: string};
        const key = groups.key;
        if (key === undefined || !identifiers.has(key.slice(0, key.indexOf('-')))) {
            return args[0] as string;
        }
        return `[${key}](${base}${key})`;
    });

    const out: string[] = [];
    let chunk: string[] = [];
    let fence = ''; // the opening fence run while inside a fenced block
    let prevBlank = true; // start of message counts as after a blank line
    let inIndented = false; // inside an indented code block
    const flush = () => {
        if (chunk.length) {
            out.push(rewrite(chunk.join('\n')));
            chunk = [];
        }
    };
    for (const line of message.split('\n')) {
        const m = FENCE_RE.exec(line);
        const blank = line.trim() === '';
        if (fence) {
            out.push(line);
            if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) {
                fence = '';
            }
        } else if (m) {
            flush();
            out.push(line);
            fence = m[1];
            inIndented = false;
        } else if (!blank && INDENTED_RE.test(line) && (prevBlank || inIndented)) {
            flush();
            out.push(line);
            inIndented = true;
        } else {
            if (!blank) {
                inIndented = false;
            }
            chunk.push(line);
        }
        prevBlank = blank;
    }
    flush();
    return out.join('\n');
}
