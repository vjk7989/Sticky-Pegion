// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';
import {useIntl} from 'react-intl';

import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';

import MattermostLogo from './mattermost_logo';

// jest maps every *.png import to src/tests/image_url_mock.json, so the rendered src is this stub.
const PNG_STUB = 'test-file-stub';
const LOGO_NAME = 'Sticky Pigeon Logo';
const sourcePath = path.join(__dirname, 'mattermost_logo.tsx');
const channelsSrc = path.resolve(__dirname, '../../..');

// The old inline SVG's path data, first segment of each path.
const OLD_PATH_FRAGMENTS = ['M396.9,47.7l2.6,53.1', 'M335.6,204.3l-1.8-74.2'];

describe('components/widgets/icons/MattermostLogo (A2-a)', () => {
    describe('AC1 markup', () => {
        test('renders a span with exactly one img child and no svg', () => {
            const {container} = renderWithContext(<MattermostLogo/>);

            const span = container.firstElementChild as HTMLElement;
            expect(span.tagName).toBe('SPAN');
            expect(span.children).toHaveLength(1);
            expect(span.querySelectorAll('img')).toHaveLength(1);
            expect(span.firstElementChild!.tagName).toBe('IMG');
            expect(container.querySelector('svg')).toBeNull();
            expect(container.querySelector('path')).toBeNull();
        });

        test('img has role=img, accessible name, empty alt and fills the span', () => {
            renderWithContext(<MattermostLogo/>);

            const img = screen.getByRole('img', {name: LOGO_NAME});
            expect(img.tagName).toBe('IMG');
            expect(img).toHaveAttribute('role', 'img');
            expect(img).toHaveAttribute('aria-label', LOGO_NAME);
            expect(img).toHaveAttribute('alt', '');
            expect(img.style.width).toBe('100%');
            expect(img.style.height).toBe('100%');
        });

        test('img src is the bundled png import (jest stub)', () => {
            renderWithContext(<MattermostLogo/>);
            expect(screen.getByRole('img', {name: LOGO_NAME})).toHaveAttribute('src', PNG_STUB);
        });

        test('source imports the A1 square mark and the file exists on disk', () => {
            const source = fs.readFileSync(sourcePath, 'utf8');
            expect(source).toMatch(/import\s+\w+\s+from\s+'images\/favicon\/android-chrome-192x192\.png';/);
            expect(fs.existsSync(path.join(channelsSrc, 'images', 'favicon', 'android-chrome-192x192.png'))).toBe(true);
        });

        test('source carries no inline svg or old path data', () => {
            const source = fs.readFileSync(sourcePath, 'utf8');
            expect(source).not.toMatch(/<svg\b/);
            expect(source).not.toMatch(/<path\b/);
            for (const fragment of OLD_PATH_FRAGMENTS) {
                expect(source).not.toContain(fragment);
            }
        });

        test('accessible name is translated through generic_icons.mattermost', () => {
            // setup_jest mocks useIntl() to a fixed English intl object, so IntlProvider messages never reach the
            // component. Spy on that shared object's formatMessage to prove the id is looked up and its result used.
            const intl = useIntl();
            const spy = jest.spyOn(intl, 'formatMessage').mockImplementation(((descriptor: {id?: string}) => (
                descriptor.id === 'generic_icons.mattermost' ? 'Sticky Pigeon-Logo' : 'other'
            )) as unknown as typeof intl.formatMessage);
            try {
                renderWithContext(<MattermostLogo/>);
                expect(spy).toHaveBeenCalledWith(expect.objectContaining({id: 'generic_icons.mattermost', defaultMessage: LOGO_NAME}));
                expect(screen.getByRole('img', {name: 'Sticky Pigeon-Logo'})).toBeInTheDocument();
                expect(screen.queryByRole('img', {name: LOGO_NAME})).not.toBeInTheDocument();
            } finally {
                spy.mockRestore();
            }
        });

        test('en catalog default for generic_icons.mattermost is the brand name', () => {
            const en = JSON.parse(fs.readFileSync(path.join(channelsSrc, 'i18n', 'en.json'), 'utf8'));
            const entry = en['generic_icons.mattermost'];
            const text = typeof entry === 'string' ? entry : entry.defaultMessage;
            expect(text).toBe(LOGO_NAME);
        });

        test('accessible name never mentions Mattermost', () => {
            renderWithContext(<MattermostLogo/>);
            const img = screen.getByRole('img');
            expect(img.getAttribute('aria-label')).not.toMatch(/mattermost/i);
        });
    });

    describe('AC2 props pass through to the span', () => {
        test('className, data-testid, id, title and aria attributes land on the span, not the img', () => {
            renderWithContext(
                <MattermostLogo
                    className='icon extra'
                    data-testid='logo'
                    id='logo-id'
                    title='a title'
                    aria-hidden='true'
                />,
            );

            const span = screen.getByTestId('logo');
            expect(span.tagName).toBe('SPAN');
            expect(span).toHaveClass('icon', 'extra');
            expect(span).toHaveAttribute('id', 'logo-id');
            expect(span).toHaveAttribute('title', 'a title');
            expect(span).toHaveAttribute('aria-hidden', 'true');

            const img = span.querySelector('img')!;
            expect(img.className).toBe('');
            expect(img).not.toHaveAttribute('id');
            expect(img).not.toHaveAttribute('data-testid');
        });

        test('style override applies to the span and does not change the img fill size', () => {
            renderWithContext(
                <MattermostLogo
                    data-testid='logo'
                    style={{width: '12px', height: '16px', display: 'inline-block'}}
                />,
            );

            const span = screen.getByTestId('logo');
            expect(span.style.width).toBe('12px');
            expect(span.style.height).toBe('16px');
            expect(span.style.display).toBe('inline-block');

            const img = span.querySelector('img')!;
            expect(img.style.width).toBe('100%');
            expect(img.style.height).toBe('100%');
        });

        test('onClick on the span fires when the img is clicked', async () => {
            const onClick = jest.fn();
            renderWithContext(
                <MattermostLogo
                    data-testid='logo'
                    onClick={onClick}
                />,
            );

            await userEvent.click(screen.getByRole('img', {name: LOGO_NAME}));
            expect(onClick).toHaveBeenCalledTimes(1);
        });

        test('no props: span has no class, id or style', () => {
            const {container} = renderWithContext(<MattermostLogo/>);
            const span = container.firstElementChild as HTMLElement;
            expect(span.attributes).toHaveLength(0);
        });

        test('empty className renders an empty class attribute and still one img', () => {
            const {container} = renderWithContext(<MattermostLogo className=''/>);
            const span = container.firstElementChild as HTMLElement;
            expect(span.className).toBe('');
            expect(span.querySelectorAll('img')).toHaveLength(1);
        });
    });

    describe('edge: many logos on one page', () => {
        test('renders N independent logos without any id attribute (no duplicate ids)', () => {
            const N = 25;
            const {container} = renderWithContext(
                <div>
                    {Array.from({length: N}, (_, i) => (
                        <MattermostLogo key={i}/>
                    ))}
                </div>,
            );

            expect(screen.getAllByRole('img', {name: LOGO_NAME})).toHaveLength(N);
            expect(container.querySelectorAll('[id]')).toHaveLength(0);
            expect(container.querySelectorAll('svg')).toHaveLength(0);
        });
    });

    // RTL: n/a. The component has no direction-dependent markup or styles; the img fills its span both ways.
});
