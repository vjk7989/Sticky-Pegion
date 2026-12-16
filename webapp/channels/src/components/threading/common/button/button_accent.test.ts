// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import path from 'node:path';

import {compileScss, declsFor} from 'sass/restyle/sp_scss_test_utils';

// 3b.8.4 (ADR-067): the active text of a transparent Button is the link colour, the tints stay on the button colour.
describe('threading button.scss accent text', () => {
    const css = compileScss(path.join(__dirname, 'button.scss'));
    const get = (selector: string, prop: string) => declsFor(css, selector).filter((d) => d.prop === prop).map((d) => d.value);

    test('active text is var(--sp-link)', () => {
        expect(get('.Button.Button___transparent:active:not(:disabled)', 'color')).toEqual(['var(--sp-link)']);
        expect(get('.Button.Button___transparent.is-active:not(:disabled)', 'color')).toEqual(['var(--sp-link)']);
    });

    test('no button-colour text is left', () => {
        expect(css).not.toMatch(/color:\s*rgba\(var\(--button-bg-rgb\), 1\)/);
    });

    test('hover text is unchanged', () => {
        expect(get('.Button.Button___transparent:hover:not(:disabled)', 'color')).toEqual(['rgba(var(--center-channel-color-rgb), 0.75)']);
    });

    test('background tints stay on the button colour', () => {
        expect(get('.Button.Button___transparent:active:not(:disabled)', 'background')).toEqual(['rgba(var(--button-bg-rgb), 0.08)']);
        expect(get('.Button.Button___transparent.is-active:not(:disabled)', 'background')).toEqual(['rgba(var(--button-bg-rgb), 0.08)']);
        expect(get('.Button.Button___transparent:hover:not(:disabled)', 'background')).toEqual(['rgba(var(--center-channel-color-rgb), 0.08)']);
    });
});
