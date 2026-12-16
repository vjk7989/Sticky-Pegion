// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.7.21 + 3b.7.35 (ADR-053): small labels use --sp-text-secondary; browse-channels footer and dividers.

const srcDir = path.resolve(__dirname, '../..');
const read = (...p: string[]) => fs.readFileSync(path.join(srcDir, ...p), 'utf8');

const emoticons = read('sass', 'components', '_emoticons.scss');
const browseRaw = read('components', 'browse_channels', 'browse_channels.scss');
const panelHeaderRaw = read('components', 'drafts', 'panel', 'panel_header.scss');

function resolved(css: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

const compiled = (file: string) => compileScss(path.join(srcDir, file));

describe('labels use --sp-text-secondary', () => {
    test('emoji picker category header (V6-5)', () => {
        expect(emoticons).toMatch(/\.emoji-picker__category-header \{[^}]*color: var\(--sp-text-secondary\); \/\/ ADR-053/);
    });

    test('drafts panel header "In:" label (V3-13)', () => {
        const css = compiled('components/drafts/panel/panel_header.scss');
        expect(resolved(css, '.PanelHeader').color).toBe('var(--sp-text-secondary)');
        expect(panelHeaderRaw).toMatch(/color: var\(--sp-text-secondary\); \/\/ ADR-053/);
        expect(resolved(css, '.PanelHeader__timestamp').color).toBe('var(--sp-text-tertiary)');
    });

    describe('browse channels', () => {
        const css = compiled('components/browse_channels/browse_channels.scss');
        const details = '#browseChannelsModal .modal-body .more-modal__row .more-modal__details #channelPurposeContainer';

        test('channel purpose text is secondary (V3-9)', () => {
            expect(declsFor(css, `${details} .more-modal__description`).find((d) => d.prop === 'color')?.value).toBe('var(--sp-text-secondary)');
        });

        test('Joined label text is secondary, its icon keeps --online-indicator', () => {
            expect(declsFor(css, `${details} #membershipIndicatorContainer span`).find((d) => d.prop === 'color')?.value).toBe('var(--sp-text-secondary)');
            expect(declsFor(css, `${details} #membershipIndicatorContainer svg`).find((d) => d.prop === 'color')?.value).toBe('var(--online-indicator)');
        });

        test('browse rows drop the inherited border-top so dividers are 1px (V3-2)', () => {
            const row = declsFor(css, '#browseChannelsModal .modal-body .more-modal__row').filter((d) => d.prop === 'border-top');
            expect(row.map((d) => d.value)).toEqual(['none']);
        });

        test('empty .filter-controls is hidden (V3-2)', () => {
            expect(declsFor(css, '#browseChannelsModal .filter-controls:empty').find((d) => d.prop === 'display')?.value).toBe('none');
        });

        test('each new declaration is marked ADR-053', () => {
            for (const needle of ['border-top: none;', 'display: none;', 'color: var(--sp-text-secondary);']) {
                const lines = browseRaw.split('\n').filter((l) => l.includes(needle));
                expect(lines.length).toBeGreaterThan(0);
                for (const l of lines) {
                    if (needle === 'display: none;' && !l.includes('//')) {
                        continue;
                    }
                    expect(l).toContain('// ADR-053');
                }
            }
        });
    });
});
