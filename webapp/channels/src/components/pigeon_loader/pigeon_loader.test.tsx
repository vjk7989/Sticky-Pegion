// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import PigeonLoader from './pigeon_loader';

describe('components/pigeon_loader', () => {
    test('renders a status with the localized label', () => {
        renderWithContext(<PigeonLoader/>);

        expect(screen.getByRole('status', {name: 'Loading Icon'})).toBeInTheDocument();
    });

    test('defaults to size 48 and the size prop sets width and height', () => {
        const {container, rerender} = renderWithContext(<PigeonLoader/>);
        const svg = container.querySelector('svg')!;
        expect(svg).toHaveAttribute('width', '48');
        expect(svg).toHaveAttribute('height', '48');
        expect(svg).toHaveAttribute('aria-hidden', 'true');

        rerender(<PigeonLoader size={24}/>);
        expect(container.querySelector('svg')).toHaveAttribute('width', '24');
        expect(container.querySelector('svg')).toHaveAttribute('height', '24');
    });

    test('renders both wing groups', () => {
        const {container} = renderWithContext(<PigeonLoader/>);

        expect(container.querySelector('.sp-pigeon__wing--near')).toBeInTheDocument();
        expect(container.querySelector('.sp-pigeon__wing--far')).toBeInTheDocument();
    });

    test('scss stops motion for prefers-reduced-motion', () => {
        const scss = fs.readFileSync(path.join(__dirname, 'pigeon_loader.scss'), 'utf8');

        expect(scss).toContain('@media (prefers-reduced-motion: reduce)');
    });
});
