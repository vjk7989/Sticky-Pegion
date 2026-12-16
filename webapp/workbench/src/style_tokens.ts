// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Workbench inline-style tokens (ADR-050, ADR-053). Names only: every value is
// a `var(--sp-*)` reference defined in channels/src/sass/base/_sp_tokens.scss.
// Dropped on purpose: rgba(var(--button-bg-rgb), 0.16) (use sp.selected, plan 3b.5.3) and
// rgba(var(--away-indicator-rgb), 0.16) (use sp.warning + sp.onWarning, plan 3b.5.4);
// the matching sp-* tokens are solid and would hurt text contrast as a fill.
// The 0.12/0.16/0.24 center-channel alpha tints move to divider/border on purpose
// (Huly look, ADR-053 rule 1), so the result is lighter.
// --error-text maps to --sp-danger-text (3b.8.8), the text-safe red; --sp-error-text is ~3.4-3.9:1 on dark.
// Each group comment names the legacy var it replaces, so migrations map mechanically.
export const sp = {

    // legacy --center-channel-color (solid text) -> content text
    text: 'var(--sp-text-content)',

    // legacy rgba(var(--center-channel-color-rgb), a) by alpha
    textSecondary: 'var(--sp-text-secondary)',
    textTertiary: 'var(--sp-text-tertiary)',
    hover: 'var(--sp-hover)', // alpha 0.04
    selected: 'var(--sp-selected)', // alpha 0.08
    divider: 'var(--sp-divider)', // alpha 0.12 (closest: 0.06)
    border: 'var(--sp-border)', // alpha 0.16 and 0.24 (closest: 0.09)

    // legacy --center-channel-bg
    panelBg: 'var(--sp-panel-bg)',

    // legacy --button-bg, --button-color
    primary: 'var(--sp-primary)',
    primaryText: 'var(--sp-primary-text)',

    // legacy --error-text, --away-indicator, --mention-bg, --link-color
    errorText: 'var(--sp-danger-text)',
    away: 'var(--sp-away)',
    mentionBg: 'var(--sp-mention-bg)',
    link: 'var(--sp-link)',

    // legacy --sidebar-bg, --sidebar-text, --sidebar-text-hover-bg, --sidebar-text-active-border
    navBg: 'var(--sp-nav-bg)',
    navText: 'var(--sp-nav-text)',
    navHover: 'var(--sp-nav-hover)',
    navSelected: 'var(--sp-nav-selected)', // selected nav row (alpha 0.08)
    navActive: 'var(--sp-nav-active)',

    // solid AA banner pair (3b.4.29), replaces rgba(var(--away-indicator-rgb), 0.16)
    warning: 'var(--sp-warning)',
    onWarning: 'var(--sp-on-warning)',

    // white chip text on user colours (plan note 13)
    chipText: 'var(--sp-tooltip-text)',

    // literal boxShadow '0 4px 16px rgba(0, 0, 0, 0.2)' (popups) -> popup shadow
    shadowPopup: 'var(--sp-shadow-popup)',

    // literal boxShadow '0 8px 32px rgba(0, 0, 0, 0.3)' (modal dialogs) -> modal shadow
    shadowModal: 'var(--sp-shadow-modal)',

    // literal modal backdrop rgba(0, 0, 0, 0.5) -> overlay
    overlay: 'var(--sp-modal-overlay)',

    // literal px padding/gap/margin -> space
    space2: 'var(--sp-space-2)',
    space4: 'var(--sp-space-4)',
    space6: 'var(--sp-space-6)',
    space8: 'var(--sp-space-8)',
    space12: 'var(--sp-space-12)',
    space16: 'var(--sp-space-16)',
    space24: 'var(--sp-space-24)',

    // literal borderRadius -> radius (3 -> 2 or 4, 10 -> 8)
    radius2: 'var(--sp-radius-2)',
    radius4: 'var(--sp-radius-4)',
    radius6: 'var(--sp-radius-6)',
    radius8: 'var(--sp-radius-8)',

    // literal fontSize -> font size (10 -> 11, 28 -> 20)
    fontSize11: 'var(--sp-font-size-11)',
    fontSize12: 'var(--sp-font-size-12)',
    fontSize14: 'var(--sp-font-size-14)',
    fontSize18: 'var(--sp-font-size-18)',
    fontSize20: 'var(--sp-font-size-20)',

    // literal control heights 24/32/36/40 -> control height
    controlHeight24: 'var(--sp-control-height-24)',
    controlHeight32: 'var(--sp-control-height-32)',
    controlHeight40: 'var(--sp-control-height-40)',

    // the navigator column width shared by tracker, docs, calendar and planner
    navigatorWidth: 'var(--sp-navigator-width)',

    // neutral default for labels and calendars (plan note 13), one of the 24 label tokens
    labelDefault: 'var(--sp-label-grey)',
} as const;

// The 24 label colours in generator order (plan note 14). The label editor shows one swatch each
// and stores the resolved hex, never the var() reference.
export const labels = [
    {name: 'red', token: 'var(--sp-label-red)'},
    {name: 'coral', token: 'var(--sp-label-coral)'},
    {name: 'blush', token: 'var(--sp-label-blush)'},
    {name: 'rose', token: 'var(--sp-label-rose)'},
    {name: 'lilac', token: 'var(--sp-label-lilac)'},
    {name: 'plum', token: 'var(--sp-label-plum)'},
    {name: 'periwinkle', token: 'var(--sp-label-periwinkle)'},
    {name: 'violet', token: 'var(--sp-label-violet)'},
    {name: 'indigo', token: 'var(--sp-label-indigo)'},
    {name: 'frost', token: 'var(--sp-label-frost)'},
    {name: 'azure', token: 'var(--sp-label-azure)'},
    {name: 'cobalt', token: 'var(--sp-label-cobalt)'},
    {name: 'navy', token: 'var(--sp-label-navy)'},
    {name: 'teal', token: 'var(--sp-label-teal)'},
    {name: 'mint', token: 'var(--sp-label-mint)'},
    {name: 'green', token: 'var(--sp-label-green)'},
    {name: 'olive', token: 'var(--sp-label-olive)'},
    {name: 'lime', token: 'var(--sp-label-lime)'},
    {name: 'amber', token: 'var(--sp-label-amber)'},
    {name: 'tangerine', token: 'var(--sp-label-tangerine)'},
    {name: 'rust', token: 'var(--sp-label-rust)'},
    {name: 'grey', token: 'var(--sp-label-grey)'},
    {name: 'pewter', token: 'var(--sp-label-pewter)'},
    {name: 'slate', token: 'var(--sp-label-slate)'},
] as const;
