// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {General} from 'mattermost-redux/constants';
import {getAutolinkedUrlSchemes} from 'mattermost-redux/selectors/entities/general';

import store from 'stores/redux_store';

import {makeInitialState} from 'packages/mattermost-redux/test/test_store';
import * as Markdown from 'utils/markdown';

function link(href: string, text?: string) {
    return `<a class="theme markdown__link" href="${href}" rel="noreferrer" target="_blank">${text || href}</a>`;
}

function withCustomSchemes(CustomUrlSchemes: string) {
    jest.spyOn(store, 'getState').mockReturnValue(makeInitialState({
        entities: {
            general: {
                config: {
                    CustomUrlSchemes,
                },
            },
        },
    }));
}

describe('autolinked URL schemes rebrand (stickypigeon)', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('constant', () => {
        test('exact default list keeps mattermost and adds stickypigeon', () => {
            expect(General.DEFAULT_AUTOLINKED_URL_SCHEMES).toEqual(['http', 'https', 'ftp', 'mailto', 'tel', 'mattermost', 'stickypigeon']);
        });

        test('no dev or auth scheme is autolinked by default', () => {
            expect(General.DEFAULT_AUTOLINKED_URL_SCHEMES).not.toContain('stickypigeon-dev');
            expect(General.DEFAULT_AUTOLINKED_URL_SCHEMES).not.toContain('stickypigeonauth');
        });
    });

    describe('selector', () => {
        test('no custom schemes: defaults include stickypigeon and mattermost', () => {
            const schemes = getAutolinkedUrlSchemes(makeInitialState({entities: {general: {config: {CustomUrlSchemes: ''}}}}));

            expect(schemes).toContain('stickypigeon');
            expect(schemes).toContain('mattermost');
        });

        test('custom schemes are appended after the defaults, defaults kept', () => {
            const schemes = getAutolinkedUrlSchemes(makeInitialState({entities: {general: {config: {CustomUrlSchemes: 'git,foo'}}}}));

            expect(schemes).toEqual([...General.DEFAULT_AUTOLINKED_URL_SCHEMES, 'git', 'foo']);
        });
    });

    describe('AC4: rendering with default settings', () => {
        beforeEach(() => {
            withCustomSchemes('');
        });

        test('stickypigeon://team/channel is linked', () => {
            expect(Markdown.format('stickypigeon://team/channel').trim()).toBe(`<p>${link('stickypigeon://team/channel')}</p>`);
        });

        test('stickypigeon:// link in the middle of a sentence is linked', () => {
            expect(Markdown.format('open stickypigeon://host/team/pl/abc now').trim()).
                toBe(`<p>open ${link('stickypigeon://host/team/pl/abc')} now</p>`);
        });

        test('stickypigeon:// link with query is linked whole', () => {
            expect(Markdown.format('stickypigeon://host/team/channels/x?a=1').trim()).
                toBe(`<p>${link('stickypigeon://host/team/channels/x?a=1')}</p>`);
        });

        test('mattermost://x is still linked', () => {
            expect(Markdown.format('mattermost://x').trim()).toBe(`<p>${link('mattermost://x')}</p>`);
        });

        test('http and https are still linked', () => {
            expect(Markdown.format('https://example.com').trim()).toBe(`<p>${link('https://example.com')}</p>`);
            expect(Markdown.format('http://example.com').trim()).toBe(`<p>${link('http://example.com')}</p>`);
        });

        test('an unknown scheme foo://x is not linked', () => {
            expect(Markdown.format('foo://x').trim()).toBe('<p>foo://x</p>');
        });

        test('a scheme that only starts with stickypigeon is not linked', () => {
            expect(Markdown.format('stickypigeonx://x').trim()).toBe('<p>stickypigeonx://x</p>');
            expect(Markdown.format('stickypigeon-dev://x').trim()).toBe('<p>stickypigeon-dev://x</p>');
        });

        test('the auth scheme is not autolinked', () => {
            expect(Markdown.format('stickypigeonauth://callback').trim()).toBe('<p>stickypigeonauth://callback</p>');
        });

        test('explicit markdown link with stickypigeon:// renders', () => {
            expect(Markdown.format('[open](stickypigeon://host/team)').trim()).toBe(`<p>${link('stickypigeon://host/team', 'open')}</p>`);
        });
    });

    describe('with custom schemes configured', () => {
        test('stickypigeon:// and mattermost:// stay linked and the custom scheme is linked', () => {
            withCustomSchemes('foo');

            expect(Markdown.format('stickypigeon://a').trim()).toBe(`<p>${link('stickypigeon://a')}</p>`);
            expect(Markdown.format('mattermost://a').trim()).toBe(`<p>${link('mattermost://a')}</p>`);
            expect(Markdown.format('foo://x').trim()).toBe(`<p>${link('foo://x')}</p>`);
        });
    });
});
