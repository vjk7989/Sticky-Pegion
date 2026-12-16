// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Design token source for the Sticky Pegion shell. Erasable TS syntax only
// (no enums, namespaces or parameter properties) so Node can strip the types.
// No Node imports: this file is also loaded by jest.

type Entry = [name: string, value: string];

const alias = (name: string, target: string): Entry => [name, `var(${target})`];
const alpha = (name: string, base: string, a: number): Entry => [name, `rgba(var(${base}), ${a})`];

// Kind 1: aliases onto the active Mattermost theme variables.
export const aliasTokens: Entry[] = [
    alias('--sp-panel-bg', '--center-channel-bg'),
    alias('--sp-nav-bg', '--sidebar-bg'),
    alias('--sp-appbar-bg', '--sidebar-teambar-bg'),
    alias('--sp-primary', '--button-bg'),
    alias('--sp-primary-text', '--button-color'),
    alias('--sp-link', '--link-color'),
    alias('--sp-online', '--online-indicator'),
    alias('--sp-away', '--away-indicator'),
    alias('--sp-dnd', '--dnd-indicator'),
    alias('--sp-text-base-rgb', '--center-channel-color-rgb'),
    alias('--sp-nav-text-rgb', '--sidebar-text-rgb'),
];

// Kind 2: ramp derived from the text colour, valid for every theme.
export const rampTokens: Entry[] = [
    ['--sp-text-caption', 'rgb(var(--sp-text-base-rgb))'],
    alpha('--sp-text-content', '--sp-text-base-rgb', 0.8),
    alpha('--sp-text-secondary', '--sp-text-base-rgb', 0.72),
    alpha('--sp-text-tertiary', '--sp-text-base-rgb', 0.5),
    alpha('--sp-text-placeholder', '--sp-text-base-rgb', 0.67),
    alpha('--sp-text-disabled', '--sp-text-base-rgb', 0.3),
    alpha('--sp-divider', '--sp-text-base-rgb', 0.06),
    alpha('--sp-border', '--sp-text-base-rgb', 0.09),
    alpha('--sp-hover', '--sp-text-base-rgb', 0.04),
    alpha('--sp-selected', '--sp-text-base-rgb', 0.08),
    alpha('--sp-ghost-hover', '--sp-text-base-rgb', 0.07),
    alpha('--sp-ghost-pressed', '--sp-text-base-rgb', 0.11),
    alpha('--sp-nav-hover', '--sp-nav-text-rgb', 0.04),
    alpha('--sp-nav-selected', '--sp-nav-text-rgb', 0.08),
    ['--sp-nav-text', 'rgb(var(--sp-nav-text-rgb))'],
];

export const surfaceKeys = [
    '--sp-app-bg',
    '--sp-back',
    '--sp-comp-header',
    '--sp-popup',
    '--sp-popup-hover',
    '--sp-popup-header',
    '--sp-tooltip-bg',
    '--sp-list-row',
    '--sp-table-header',
    '--sp-card-bg',
    '--sp-card-border',
    '--sp-code-bg',
    '--sp-focus',
    '--sp-modal-overlay',
    '--sp-button-hover',
    '--sp-button-pressed',
    '--sp-color-scheme',
    '--sp-danger-text',
];

// Mixes #rrggbb towards white (to=255) or black (to=0) by pct, rounded per channel.
const mixHex = (hex: string, to: number, pct: number) => '#' + [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(c + (((to - c) * pct) / 100)).toString(16).padStart(2, '0').toUpperCase();
}).join('');

const FOCUS = '#5190EC';

const surfaceValues = {
    dark: ['#161719', '#0E0F10', '#1E2024', '#1F2328', '#2C3139', '#323842', '#2C3139', '#1D1F23', '#1A1C20', 'rgba(222, 222, 240, .055)', 'rgba(255, 255, 255, .06)', '#262F40', FOCUS, 'rgba(0, 0, 0, .6)', mixHex(FOCUS, 255, 12), mixHex(FOCUS, 0, 12), 'dark', '#F47171'],
    light: ['#F1F1F4', '#D9D9DD', '#FBFBFC', '#FFFFFF', '#EBEBEB', '#EBEBEB', '#444248', '#F7F7F8', '#EFEFF2', 'rgba(0, 0, 0, .03)', 'rgba(0, 0, 0, .04)', 'rgba(0, 0, 0, .05)', FOCUS, 'rgba(0, 0, 0, .4)', '#3575DE', '#1C52AB', 'light', '#B34139'],
};

const mix = (pct: number) => `color-mix(in srgb, var(--center-channel-bg), rgb(var(--sp-text-base-rgb)) ${pct}%)`;

// Custom themes: derived from the user's centre-channel colours.
const surfaceCustom = [
    'var(--center-channel-bg)',
    'color-mix(in srgb, var(--center-channel-bg), #000 12%)',
    mix(3),
    mix(6),
    mix(10),
    mix(14),
    '#2C3139',
    'var(--center-channel-bg)',
    mix(2),
    'rgba(var(--sp-text-base-rgb), .04)',
    'rgba(var(--sp-text-base-rgb), .08)',
    mix(8),
    'var(--button-bg)',
    'rgba(0, 0, 0, .4)',
    'color-mix(in srgb, var(--sp-primary), white 12%)',
    'color-mix(in srgb, var(--sp-primary), black 12%)',
    'light',
    'var(--error-text)',
];

const TOOLTIP_INDEX = surfaceKeys.indexOf('--sp-tooltip-bg');
const OVERLAY_INDEX = surfaceKeys.indexOf('--sp-modal-overlay');
const SCHEME_INDEX = surfaceKeys.indexOf('--sp-color-scheme');

const darkOverrides: Record<number, string> = {[OVERLAY_INDEX]: 'rgba(0, 0, 0, .6)', [SCHEME_INDEX]: 'dark'};

export const surfaceBlocks: Array<{selector: string; values: string[]}> = [
    {selector: ':root,\nhtml[data-sp-theme="light"]', values: surfaceValues.light},
    {selector: 'html[data-sp-theme="dark"]', values: surfaceValues.dark},
    {selector: 'html[data-sp-theme="custom-light"]', values: surfaceCustom.map((v, i) => (i === TOOLTIP_INDEX ? '#444248' : v))},
    {selector: 'html[data-sp-theme="custom-dark"]', values: surfaceCustom.map((v, i) => darkOverrides[i] ?? v)},
];

const px = (n: number) => `${n}px`;
const spaces = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 32, 36, 40, 44, 48, 56, 64];
const fontSizes = [11, 12, 14, 16, 18, 20];
const weights = [400, 500, 600, 700];
const heights = [24, 32, 40, 48];
const radii = [2, 4, 6, 8, 16];

// Shared scales, identical in every theme.
export const sharedTokens: Entry[] = [
    ['--sp-primary-base', '#205DC2'],
    ['--sp-primary-hover', '#3575DE'],
    ['--sp-primary-pressed', '#1C52AB'],
    ['--sp-primary-outline', '#5190EC'],
    ['--sp-secondary', '#D3E1F8'],
    ['--sp-secondary-hover', '#BDD2F5'],
    ['--sp-secondary-pressed', '#A7C3F1'],
    ['--sp-positive', '#05A05C'],
    ['--sp-positive-solid', '#037A47'],
    ['--sp-positive-hover', '#05AD63'],
    ['--sp-positive-pressed', '#019253'],
    ['--sp-negative', '#CB4B42'],
    ['--sp-negative-hover', '#DC5148'],
    ['--sp-negative-pressed', '#B34139'],
    ['--sp-error', '#EB5757'],
    ['--sp-urgent', '#F5694A'],
    ['--sp-warning', '#F2994A'],
    ['--sp-on-warning', '#1E1F21'],
    ['--sp-won', '#34DB80'],
    ['--sp-inbox-dot', '#F47758'],

    // Label palette: Huly's open-source palette restated under our names (ADR-056); grey is the neutral default.
    ['--sp-label-red', '#D15045'],
    ['--sp-label-coral', '#DB877D'],
    ['--sp-label-blush', '#EF86AA'],
    ['--sp-label-rose', '#EB5181'],
    ['--sp-label-lilac', '#DC85F5'],
    ['--sp-label-plum', '#925CB1'],
    ['--sp-label-periwinkle', '#7B86C6'],
    ['--sp-label-violet', '#8458E3'],
    ['--sp-label-indigo', '#6260C2'],
    ['--sp-label-frost', '#8BB0F9'],
    ['--sp-label-azure', '#4CA6EE'],
    ['--sp-label-cobalt', '#5195D7'],
    ['--sp-label-navy', '#1467B3'],
    ['--sp-label-teal', '#167B82'],
    ['--sp-label-mint', '#58B99D'],
    ['--sp-label-green', '#46A44F'],
    ['--sp-label-olive', '#709A3F'],
    ['--sp-label-lime', '#83AF12'],
    ['--sp-label-amber', '#D29840'],
    ['--sp-label-tangerine', '#D27540'],
    ['--sp-label-rust', '#BF5C24'],
    ['--sp-label-grey', '#A1A1A1'],
    ['--sp-label-pewter', '#939395'],
    ['--sp-label-slate', '#758595'],
    ...fontSizes.map((n): Entry => [`--sp-font-size-${n}`, px(n)]),
    ...weights.map((n): Entry => [`--sp-font-weight-${n}`, String(n)]),
    ['--sp-line-height-ui', '16px'],
    ['--sp-font-sans', "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"],
    ['--sp-font-mono', "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace"],
    ...spaces.map((n): Entry => [`--sp-space-${n}`, px(n)]),
    ...heights.map((n): Entry => [`--sp-control-height-${n}`, px(n)]),
    ...radii.map((n): Entry => [`--sp-radius-${n}`, px(n)]),
    ['--sp-shadow-popup', '0 0 8px rgba(0, 0, 0, .2)'],
    ['--sp-shadow-popover', '0 8px 12px rgba(0, 0, 0, .2)'],
    ['--sp-shadow-modal', '0 24px 24px 4px rgba(0, 0, 0, .25)'],
    ['--sp-duration', '.15s'],
    ['--sp-duration-transform', '.2s'],
    ['--sp-ease', 'cubic-bezier(.25, .46, .45, .94)'],
    ['--sp-ease-spring', 'cubic-bezier(.28, 1.92, .39, .56)'],
    ['--sp-appbar-width', '68px'],
    ['--sp-navigator-width', '280px'],
    ['--sp-aside-width', '400px'],
    ['--sp-header-height', '56px'],
    ['--sp-statusbar-height', '36px'],
    ['--sp-tooltip-text', '#FFFFFF'],
    ['--sp-tooltip-chip', 'rgba(255, 255, 255, .1)'],
    alias('--sp-error-text', '--error-text'),
    alias('--sp-mention-bg', '--mention-bg'),
    alias('--sp-nav-active', '--sidebar-text-active-border'),
];

const decls = (entries: Entry[]) => entries.map(([k, v]) => `    ${k}: ${v};`).join('\n');

export function renderSpTokensScss(): string {
    const rootBlock = `:root {\n${decls([...aliasTokens, ...rampTokens, ...sharedTokens])}\n}`;
    const blocks = surfaceBlocks.map(({selector, values}) => {
        const entries = surfaceKeys.map((k, i): Entry => [k, values[i]]);
        return `${selector} {\n${decls(entries)}\n}`;
    });
    return [
        '// GENERATED by scripts/build_sp_tokens.mjs from src/sass/tokens/sp_tokens.ts — do not edit',
        rootBlock,
        ...blocks,
    ].join('\n\n') + '\n';
}
