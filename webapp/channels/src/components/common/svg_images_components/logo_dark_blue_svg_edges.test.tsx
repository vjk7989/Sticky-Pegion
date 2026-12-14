// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import Logo from './logo_dark_blue_svg';

jest.mock('images/logo.png', () => 'sp-wordmark.png');

describe('LogoDarkBlueSvg edge cases', () => {
    test('renders an img of the wordmark and no inline svg', () => {
        const {container} = renderWithContext(<Logo/>);

        expect(container.querySelector('svg')).toBeNull();
        const imgs = container.querySelectorAll('img');
        expect(imgs).toHaveLength(1);
        expect(imgs[0]).toHaveAttribute('src', 'sp-wordmark.png');
    });

    test('alt text names the product and not the legacy brand', () => {
        renderWithContext(<Logo/>);

        const img = screen.getByRole('img');
        expect(img.getAttribute('alt')).toMatch(/Sticky Pigeon/);
        expect(img.getAttribute('alt')).not.toMatch(/mattermost/i);
    });

    test('keeps the aspect ratio with object-fit contain', () => {
        renderWithContext(
            <Logo
                width={116}
                height={20}
            />,
        );

        expect(screen.getByRole('img')).toHaveStyle({objectFit: 'contain'});
    });

    test('height-only prop sets height and leaves width to the browser', () => {
        renderWithContext(<Logo height={40}/>);

        const img = screen.getByRole('img');
        expect(img).toHaveAttribute('height', '40');
        expect(img).not.toHaveAttribute('width');
    });

    test('explicit height wins over the 30px default even when width is set', () => {
        renderWithContext(
            <Logo
                width={200}
                height={12}
            />,
        );

        const img = screen.getByRole('img');
        expect(img).toHaveAttribute('width', '200');
        expect(img).toHaveAttribute('height', '12');
    });

    test('no className prop leaves no class attribute', () => {
        renderWithContext(<Logo/>);

        expect(screen.getByRole('img')).not.toHaveAttribute('class');
    });

    test('className with several classes is applied as-is', () => {
        renderWithContext(<Logo className='a b'/>);

        const img = screen.getByRole('img');
        expect(img).toHaveClass('a');
        expect(img).toHaveClass('b');
    });
});
