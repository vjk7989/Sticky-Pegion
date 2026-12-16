// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {DeepPartial} from '@mattermost/types/utilities';

import {renderWithContext} from 'tests/react_testing_utils';

import type {GlobalState} from 'types/store';

import HeaderFooterNotLoggedIn from './header_footer_template';

// 3b.7.4 edge cases: the bare-route footer (used by /reset_password, /reset_password_complete, /claim,
// /select_team, /create_team and /oauth/authorize) reads "© {year} Sticky Pigeon" and shows no "Mattermost".
// Edges: empty config, every footer link set, the server's default footer links, the year rolling over at
// midnight on 31 December (fake clock, TZ=UTC), a re-render across the rollover, and the body class lifecycle.

function makeState(config: Record<string, string>): DeepPartial<GlobalState> {
    return {
        entities: {
            general: {config},
            users: {currentUserId: ''},
        },
    };
}

// The server defaults (server/public/model/config.go SupportSettingsDefault*Link on ProductLinkBase).
const DEFAULT_LINKS = {
    AboutLink: 'https://stickypigeon.example/pl/about-mattermost',
    PrivacyPolicyLink: 'https://stickypigeon.example/pl/privacy-policy/',
    TermsOfServiceLink: 'https://stickypigeon.example/pl/terms-of-use/',
    HelpLink: 'https://stickypigeon.example/pl/help/',
};

const NEUTRAL_LINKS = {
    AboutLink: 'https://example.com/about',
    PrivacyPolicyLink: 'https://example.com/privacy',
    TermsOfServiceLink: 'https://example.com/terms',
    HelpLink: 'https://example.com/help',
};

// Every attribute value and text node of the rendered tree.
function allStrings(root: Element): string[] {
    const out: string[] = [root.textContent ?? ''];
    root.querySelectorAll('*').forEach((el) => {
        for (const attr of Array.from(el.attributes)) {
            out.push(`${el.tagName.toLowerCase()}[${attr.name}]=${attr.value}`);
        }
    });
    return out;
}

describe('3b.7.4 edge: copyright line', () => {
    test('empty config: the line is exactly "© {year} Sticky Pigeon"', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        expect(container.querySelector('#copyright')!.textContent).toBe(`© ${new Date().getFullYear()} Sticky Pigeon`);
    });

    test('the line is a single year, not a range, and has no "Inc."', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        const text = container.querySelector('#copyright')!.textContent!;
        expect(text).toMatch(/^© \d{4} Sticky Pigeon$/);
        expect(text).not.toMatch(/\d{4}\s*-\s*\d{4}/);
        expect(text).not.toContain('Inc.');
    });

    test('the copyright span keeps the classes the footer scss targets (.footer-link.copyright)', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        const span = container.querySelector('#copyright')!;
        expect(span.classList.contains('footer-link')).toBe(true);
        expect(span.classList.contains('copyright')).toBe(true);
        expect(span.closest('.footer-pane')).not.toBeNull();
    });

    test('a custom SiteName does not change the copyright holder', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({SiteName: 'Mattermost'}));
        expect(container.querySelector('#copyright')!.textContent).toBe(`© ${new Date().getFullYear()} Sticky Pigeon`);
        expect(container.textContent).not.toContain('Mattermost');
    });
});

describe('3b.7.4 edge: the year rolls over (TZ=UTC)', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    test('31 Dec 23:59:59.999 renders the old year', () => {
        jest.useFakeTimers({now: new Date(2026, 11, 31, 23, 59, 59, 999)});
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        expect(container.querySelector('#copyright')!.textContent).toBe('© 2026 Sticky Pigeon');
    });

    test('1 Jan 00:00:00.000 renders the new year', () => {
        jest.useFakeTimers({now: new Date(2027, 0, 1, 0, 0, 0, 0)});
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        expect(container.querySelector('#copyright')!.textContent).toBe('© 2027 Sticky Pigeon');
    });

    test('a page left open across midnight shows the new year on its next render', () => {
        jest.useFakeTimers({now: new Date(2026, 11, 31, 23, 59, 59, 0)});
        const {container, rerender} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        expect(container.querySelector('#copyright')!.textContent).toBe('© 2026 Sticky Pigeon');

        jest.setSystemTime(new Date(2027, 0, 1, 0, 0, 1, 0));
        rerender(<HeaderFooterNotLoggedIn><span>{'rerendered'}</span></HeaderFooterNotLoggedIn>);
        expect(container.querySelector('#copyright')!.textContent).toBe('© 2027 Sticky Pigeon');
    });

    test('a four-digit year far ahead (9999) renders as is', () => {
        jest.useFakeTimers({now: new Date(9999, 5, 1)});
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        expect(container.querySelector('#copyright')!.textContent).toBe('© 9999 Sticky Pigeon');
    });
});

describe('3b.7.4 edge: no "Mattermost" anywhere on the page', () => {
    test('empty config: no text and no attribute contains "Mattermost"', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        expect(allStrings(container).filter((s) => s.includes('Mattermost'))).toEqual([]);
    });

    test('all four footer links set: no text and no attribute contains "mattermost" in any case', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState(NEUTRAL_LINKS));
        expect(container.querySelectorAll('.footer-link')).toHaveLength(5);
        expect(allStrings(container).filter((s) => (/mattermost/i).test(s))).toEqual([]);
    });

    test('server default footer links: no visible text contains "Mattermost"', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState(DEFAULT_LINKS));
        expect(container.textContent).not.toMatch(/mattermost/i);
        expect(allStrings(container).filter((s) => s.includes('Mattermost'))).toEqual([]);
    });

    test('server default footer links: only the About href carries lowercase "mattermost" (see the todo below)', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState(DEFAULT_LINKS));
        expect(allStrings(container).filter((s) => (/mattermost/i).test(s))).toEqual([
            'a[href]=https://stickypigeon.example/pl/about-mattermost',
        ]);
    });

    test.todo('FINDING: server/public/model/config.go:187 SupportSettingsDefaultAboutLink ends in "/pl/about-mattermost", so the bare-route footer About href carries "mattermost" (outside 3b.7.4 files)');

    test('children are rendered inside the template and the footer still has no "Mattermost"', () => {
        const {container} = renderWithContext(
            <HeaderFooterNotLoggedIn><div id='child'>{'Password Reset'}</div></HeaderFooterNotLoggedIn>,
            makeState({}),
        );
        expect(container.querySelector('.row.content #child')).not.toBeNull();
        expect(container.querySelector('#footer_section')!.textContent).not.toContain('Mattermost');
    });
});

describe('3b.7.4 edge: body class lifecycle that the bare-route background depends on', () => {
    afterEach(() => {
        document.body.className = '';
    });

    test('mount adds body.sticky and never adds app__body (the page is a bare route)', () => {
        const {unmount} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        expect(document.body.classList.contains('sticky')).toBe(true);
        expect(document.body.classList.contains('app__body')).toBe(false);
        unmount();
        expect(document.body.classList.contains('sticky')).toBe(false);
    });
});
