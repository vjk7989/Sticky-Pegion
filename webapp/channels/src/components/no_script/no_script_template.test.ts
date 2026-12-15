// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

const raw = fs.readFileSync(path.join(__dirname, 'no_script_template.html'), 'utf8');
const html = raw.replace(/\r\n/g, '\n');

// Text between the opening and closing <noscript> tags, whitespace collapsed.
function noscriptText(source: string): string {
    const match = (/<noscript\b[^>]*>([\s\S]*?)<\/noscript>/i).exec(source);
    return match ? match[1].replace(/\s+/g, ' ').trim() : '';
}

describe('no_script_template.html', () => {
    test('contains no "Mattermost" in any case or form', () => {
        expect(html).not.toMatch(/mattermost/i);
    });

    test('text reads exactly "To use Sticky Pigeon, please enable JavaScript."', () => {
        expect(noscriptText(html)).toBe('To use Sticky Pigeon, please enable JavaScript.');
    });

    test('product name appears exactly once', () => {
        expect(html.match(/Sticky Pigeon/g)).toHaveLength(1);
    });

    test('is a single, closed <noscript> element (root.html inlines it via html-loader)', () => {
        expect(html.trim().startsWith('<noscript')).toBe(true);
        expect(html.trim().endsWith('</noscript>')).toBe(true);
        expect(html.match(/<noscript\b/g)).toHaveLength(1);
        expect(html.match(/<\/noscript>/g)).toHaveLength(1);
    });

    test('root.html still inlines the template', () => {
        const root = fs.readFileSync(path.join(__dirname, '..', '..', 'root.html'), 'utf8');
        expect(root).toContain("require('html-loader!./components/no_script/no_script_template.html')");
    });
});
