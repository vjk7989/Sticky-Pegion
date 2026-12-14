// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import Logo from './logo_dark_blue_svg';

jest.mock('images/logo.png', () => 'logo.png');

describe('LogoDarkBlueSvg', () => {
    test('renders the wordmark image with a 30px default height', () => {
        renderWithContext(<Logo/>);

        const img = screen.getByAltText('Sticky Pigeon');
        expect(img).toHaveAttribute('src', 'logo.png');
        expect(img).toHaveAttribute('height', '30');
        expect(img).not.toHaveAttribute('width');
    });

    test('applies width, height and className props', () => {
        renderWithContext(
            <Logo
                width={116}
                height={20}
                className='custom'
            />,
        );

        const img = screen.getByAltText('Sticky Pigeon');
        expect(img).toHaveAttribute('width', '116');
        expect(img).toHaveAttribute('height', '20');
        expect(img).toHaveClass('custom');
    });

    test('does not force a height when only width is given', () => {
        renderWithContext(<Logo width={100}/>);

        const img = screen.getByAltText('Sticky Pigeon');
        expect(img).toHaveAttribute('width', '100');
        expect(img).not.toHaveAttribute('height');
    });
});
