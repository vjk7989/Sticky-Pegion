// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

// 3b.7.34 (ADR-053): code blocks paint one surface (.post-code), and the highlight.js webpack rules match Windows paths.

const channelsRoot = path.resolve(__dirname, '../../..');
const markdown = fs.readFileSync(path.join(channelsRoot, 'src', 'sass', 'layout', '_markdown.scss'), 'utf8');
const webpackConfig = fs.readFileSync(path.join(channelsRoot, 'webpack.config.js'), 'utf8');

function hljsBlock(): string {
    const postCode = markdown.indexOf('\n.post-code {');
    expect(postCode).toBeGreaterThan(-1);
    const start = markdown.indexOf('    .hljs {', postCode);
    expect(start).toBeGreaterThan(-1);
    return markdown.slice(start, markdown.indexOf('}', start));
}

function ruleRegex(key: 'exclude' | 'test'): RegExp {
    const line = webpackConfig.split('\n').find((l) => l.includes('highlight') && l.trim().startsWith(`${key}:`));
    expect(line).toBeDefined();
    const m = (line as string).match(/:\s*\/(.*)\/,\s*$/);
    expect(m).not.toBeNull();
    return new RegExp((m as RegExpMatchArray)[1]);
}

const WINDOWS = 'C:\\x\\node_modules\\highlight.js\\styles\\github.css';
const POSIX = '/x/node_modules/highlight.js/styles/github.css';

describe('.post-code .hljs', () => {
    const block = hljsBlock();

    test.each([
        ['background', 'transparent'],
        ['margin', '0'],
        ['border', '0'],
        ['border-radius', 'inherit'],
    ])('%s: %s', (prop, value) => {
        expect(block).toMatch(new RegExp(`^\\s*${prop}:\\s*${value}\\s*;`, 'm'));
    });

    test('declarations carry the ADR-053 marker', () => {
        expect(block.match(/ADR-053/g)?.length).toBe(4);
    });
});

describe('webpack highlight.js rules', () => {
    test.each([['exclude'], ['test']] as const)('%s matches Windows and POSIX paths', (key) => {
        const re = ruleRegex(key);
        expect(re.test(WINDOWS)).toBe(true);
        expect(re.test(POSIX)).toBe(true);
    });

    test('rules do not match other packages', () => {
        expect(ruleRegex('exclude').test('C:\\x\\node_modules\\other\\styles\\a.css')).toBe(false);
        expect(ruleRegex('test').test('/x/node_modules/other/styles/a.css')).toBe(false);
    });
});
