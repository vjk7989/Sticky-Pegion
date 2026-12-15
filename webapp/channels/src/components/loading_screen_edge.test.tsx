// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {FormattedMessage} from 'react-intl';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import LoadingScreen from './loading_screen';

jest.unmock('react-intl');

function expectSinglePigeonStatus(container: HTMLElement) {
    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toHaveClass('PigeonLoader', 'spinner');
    expect(statuses[0].querySelector('[role="status"]')).not.toBeInTheDocument();
    expect(container.querySelectorAll('svg.sp-pigeon')).toHaveLength(1);
    expect(container.querySelector('svg.sp-pigeon')).toHaveAttribute('width', '48');
    expect(container.querySelector('svg.sp-pigeon')).toHaveAttribute('height', '48');
}

describe('components/LoadingScreen edge cases', () => {
    test('without a message: default localized text, one pigeon status at 48', () => {
        const {container} = renderWithContext(<LoadingScreen/>);

        expectSinglePigeonStatus(container);
        expect(screen.getByText('Loading')).toBeVisible();
        expect(screen.getByTestId('loadingSpinner')).toHaveClass('LoadingSpinner', 'with-text');
    });

    test('with an empty-string message: falls back to the default text', () => {
        const {container} = renderWithContext(<LoadingScreen message=''/>);

        expectSinglePigeonStatus(container);
        expect(screen.getByText('Loading')).toBeVisible();
    });

    test('with a node message: renders it and still one status', () => {
        const text = 'Fetching posts';
        const {container} = renderWithContext(
            <LoadingScreen message={<strong>{text}</strong>}/>,
        );

        expectSinglePigeonStatus(container);
        expect(screen.getByText('Fetching posts')).toBeVisible();
        expect(screen.queryByText('Loading')).not.toBeInTheDocument();
    });

    test('default text and status label are localized', () => {
        const {container} = renderWithContext(
            <LoadingScreen/>,
            {},
            {intlMessages: {'loading_screen.loading': 'Chargement en cours', 'generic_icons.loading': 'Icône de chargement'}},
        );

        expectSinglePigeonStatus(container);
        expect(screen.getByText('Chargement en cours')).toBeVisible();
        expect(screen.getByRole('status', {name: 'Icône de chargement'})).toBeInTheDocument();
    });

    test('a FormattedMessage message is rendered translated', () => {
        renderWithContext(
            <LoadingScreen
                message={
                    <FormattedMessage
                        id='edge.loading_screen.msg'
                        defaultMessage='Default edge'
                    />
                }
            />,
            {},
            {intlMessages: {'edge.loading_screen.msg': 'Translated edge'}},
        );

        expect(screen.getByText('Translated edge')).toBeVisible();
        expect(screen.getAllByRole('status')).toHaveLength(1);
    });

    test('keeps the default layout: relative position, loading-screen class, loading__content', () => {
        const {container} = renderWithContext(<LoadingScreen/>);

        const root = screen.getByTestId('loading-screen');
        expect(root).toHaveClass('loading-screen');
        expect(root).not.toHaveClass('loading-screen--in-middle');
        expect(root).toHaveStyle({position: 'relative'});
        expect(container.querySelector('.loading__content #loadingSpinner')).toBeInTheDocument();
    });

    test('keeps position, style, className and centered props', () => {
        renderWithContext(
            <LoadingScreen
                position='absolute'
                style={{top: '10px', position: 'fixed'}}
                className='custom-class'
                centered={true}
            />,
        );

        const root = screen.getByTestId('loading-screen');
        expect(root).toHaveClass('loading-screen', 'custom-class', 'loading-screen--in-middle');

        // style overrides position, as before
        expect(root).toHaveStyle({top: '10px', position: 'fixed'});
        expect(screen.getAllByRole('status')).toHaveLength(1);
    });

    test('position prop applies when style does not override it', () => {
        renderWithContext(<LoadingScreen position='absolute'/>);

        expect(screen.getByTestId('loading-screen')).toHaveStyle({position: 'absolute'});
    });

    test('no compass ring or font awesome spinner is rendered', () => {
        const {container} = renderWithContext(<LoadingScreen message='x'/>);

        expect(container.querySelector('.fa-spinner')).not.toBeInTheDocument();
        expect(container.querySelectorAll('.spinner')).toHaveLength(1);
    });
});
