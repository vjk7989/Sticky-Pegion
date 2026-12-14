// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

const I18N_DIR = __dirname;

const OLD_THEME_KEYS = ['denim', 'sapphire', 'quartz', 'indigo', 'onyx'];
const NEW_OPTIONS: Record<string, string> = {
    'admin.customization.defaultTheme.options.sticky_pigeon_light': 'Sticky Pigeon Light',
    'admin.customization.defaultTheme.options.sticky_pigeon_dark': 'Sticky Pigeon Dark',
};
const OLD_OPTION_IDS = OLD_THEME_KEYS.map((key) => `admin.customization.defaultTheme.options.${key}`);
const ALLOWED_THEMES_IDS = ['admin.customization.allowedThemesDesc', 'admin.customization.allowedThemesPlaceholder'];

type EnEntry = {defaultMessage: string; description?: string};

const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(I18N_DIR, file), 'utf8'));

// en.json stores {defaultMessage, description}; locale catalogs store plain strings.
const enMessage = (en: Record<string, EnEntry | string>, id: string): string | undefined => {
    const entry = en[id];
    if (entry === undefined) {
        return undefined;
    }
    return typeof entry === 'string' ? entry : entry.defaultMessage;
};

// Top-level ICU argument names, e.g. {count} or {count, plural, ...}. Text inside quotes ('{x}') is literal.
const icuArgNames = (message: string): string[] => {
    const names = new Set<string>();
    const unquoted = message.replace(/'[^']*'/g, '');
    const re = /\{\s*([A-Za-z_][\w]*)\s*[,}]/g;
    let match;
    while ((match = re.exec(unquoted)) !== null) {
        names.add(match[1]);
    }
    return [...names].sort();
};

const wordRe = (key: string) => new RegExp(`\\b${key}\\b`, 'i');

const localeFiles = fs.readdirSync(I18N_DIR).filter((f) => f.endsWith('.json') && f !== 'en.json').sort();

describe('theme option catalogs (THadm)', () => {
    describe('AC3: en.json', () => {
        const en = readJson('en.json') as Record<string, EnEntry | string>;

        test.each(Object.entries(NEW_OPTIONS))('%s exists with English %p', (id, value) => {
            expect(enMessage(en, id)).toBe(value);
        });

        test.each(OLD_OPTION_IDS)('old option id %s is gone', (id) => {
            expect(en).not.toHaveProperty([id]);
        });

        test('no other defaultTheme.options id exists', () => {
            const ids = Object.keys(en).filter((id) => id.startsWith('admin.customization.defaultTheme.options.')).sort();
            expect(ids).toEqual(Object.keys(NEW_OPTIONS).sort());
        });

        test.each(ALLOWED_THEMES_IDS)('%s names both new keys and no old key', (id) => {
            const message = enMessage(en, id);
            expect(message).toBeDefined();
            expect(message).toContain('sticky_pigeon_light');
            expect(message).toContain('sticky_pigeon_dark');
            for (const key of OLD_THEME_KEYS) {
                expect(message).not.toMatch(wordRe(key));
            }
        });

        // The description is translator context; it must not tell translators about theme names that no longer exist.
        test('allowedThemesDesc description does not list old theme keys', () => {
            const entry = en['admin.customization.allowedThemesDesc'] as EnEntry;
            for (const key of OLD_THEME_KEYS) {
                expect(entry.description ?? '').not.toMatch(wordRe(key));
            }
        });

        test.each(Object.keys(NEW_OPTIONS))('%s has a description', (id) => {
            const entry = en[id] as EnEntry;
            expect(typeof entry.description).toBe('string');
            expect(entry.description!.length).toBeGreaterThan(0);
        });
    });

    describe('AC4: locale catalogs', () => {
        const en = readJson('en.json') as Record<string, EnEntry | string>;

        test('there are locale catalogs to check', () => {
            expect(localeFiles.length).toBeGreaterThan(0);
        });

        describe.each(localeFiles)('%s', (file) => {
            let catalog: Record<string, string>;

            test('parses as a JSON object of strings', () => {
                expect(() => {
                    catalog = readJson(file);
                }).not.toThrow();
                expect(catalog).toBeInstanceOf(Object);
                expect(Array.isArray(catalog)).toBe(false);
            });

            test('the 5 old option ids are absent', () => {
                catalog = readJson(file);
                for (const id of OLD_OPTION_IDS) {
                    expect(catalog).not.toHaveProperty([id]);
                }
            });

            test('the 2 new option ids are present with the exact brand names', () => {
                catalog = readJson(file);
                for (const [id, value] of Object.entries(NEW_OPTIONS)) {
                    expect(catalog[id]).toBe(value);
                }
            });

            test('allowedThemes translations, when present, name only the new keys and keep the ICU args of en.json', () => {
                catalog = readJson(file);
                for (const id of ALLOWED_THEMES_IDS) {
                    const translation = catalog[id];
                    if (translation === undefined) {
                        continue;
                    }
                    expect(translation).toContain('sticky_pigeon_light');
                    expect(translation).toContain('sticky_pigeon_dark');
                    for (const key of OLD_THEME_KEYS) {
                        expect(translation).not.toMatch(wordRe(key));
                    }
                    expect(icuArgNames(translation)).toEqual(icuArgNames(enMessage(en, id)!));
                }
            });
        });
    });

    describe('icuArgNames helper', () => {
        test.each([
            ['', []],
            ['no args', []],
            ['Hi {name}', ['name']],
            ['{count, plural, one {# item} other {# items}}', ['count']],
            ["quoted '{notArg}' text", []],
        ])('%p -> %p', (message, expected) => {
            expect(icuArgNames(message as string)).toEqual(expected);
        });
    });
});
