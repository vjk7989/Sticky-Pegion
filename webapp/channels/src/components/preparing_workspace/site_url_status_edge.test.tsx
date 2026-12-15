// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import SiteUrlStatus, {SITE_URL_ERROR_ID, SiteUrlStatuses} from './site_url_status';
import type {SiteUrlStatusType} from './site_url_status';

describe('SiteUrlStatus loader (3b.1.7)', () => {
    test('Testing shows exactly one PigeonLoader status at 24px with the kept spinner class and text', () => {
        const {container} = renderWithContext(<SiteUrlStatus status={SiteUrlStatuses.Testing}/>);

        const statuses = screen.getAllByRole('status');
        expect(statuses).toHaveLength(1);
        expect(statuses[0]).toHaveAccessibleName('Loading Icon');
        expect(statuses[0]).toHaveClass('PigeonLoader', 'SiteUrl__status-spinner');

        const svg = statuses[0].querySelector('svg')!;
        expect(svg).toHaveAttribute('width', '24');
        expect(svg).toHaveAttribute('height', '24');

        // Layout kept: the loader sits inside the plain status row, before the text.
        const row = container.firstElementChild!;
        expect(row).toHaveClass('SiteUrl__status');
        expect(row).not.toHaveClass('SiteUrl__status--error');
        expect(row).not.toHaveClass('SiteUrl__status--success');
        expect(row.firstElementChild).toBe(statuses[0]);
        expect(row).toHaveTextContent('Testing URL');
    });

    test('Testing renders no <img> and no apng source', () => {
        const {container} = renderWithContext(<SiteUrlStatus status={SiteUrlStatuses.Testing}/>);

        expect(container.querySelector('img')).toBeNull();
        expect(container.innerHTML).not.toMatch(/\.apng/);
    });

    test('Idle renders nothing', () => {
        const {container} = renderWithContext(<SiteUrlStatus status={SiteUrlStatuses.Idle}/>);

        expect(container).toBeEmptyDOMElement();
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('unknown status renders nothing', () => {
        const {container} = renderWithContext(<SiteUrlStatus status={'Bogus' as SiteUrlStatusType}/>);

        expect(container).toBeEmptyDOMElement();
    });

    test('Invalid keeps the error row, id and icon, with no loader', () => {
        const {container} = renderWithContext(<SiteUrlStatus status={SiteUrlStatuses.Invalid}/>);

        const row = container.firstElementChild!;
        expect(row).toHaveAttribute('id', SITE_URL_ERROR_ID);
        expect(row).toHaveClass('SiteUrl__status', 'SiteUrl__status--error');
        expect(row.querySelector('i.icon.icon-alert-outline')).not.toBeNull();
        expect(row).toHaveTextContent('Enter only http:// or https://');
        expect(screen.queryByRole('status')).toBeNull();
        expect(container.querySelector('.SiteUrl__status-spinner')).toBeNull();
    });

    test('Success keeps the success row and check icon, with no loader', () => {
        const {container} = renderWithContext(<SiteUrlStatus status={SiteUrlStatuses.Success}/>);

        const row = container.firstElementChild!;
        expect(row).toHaveClass('SiteUrl__status', 'SiteUrl__status--success');
        expect(row.querySelector('i.icon.icon-check')).not.toBeNull();
        expect(row).toHaveTextContent('Test successful. This is a valid URL.');
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('Failed keeps the error row without the field error id, with no loader', () => {
        const {container} = renderWithContext(<SiteUrlStatus status={SiteUrlStatuses.Failed}/>);

        const row = container.firstElementChild!;
        expect(row).toHaveClass('SiteUrl__status', 'SiteUrl__status--error');
        expect(row).not.toHaveAttribute('id');
        expect(row.querySelector('i.icon.icon-alert-outline')).not.toBeNull();
        expect(row).toHaveTextContent('Test unsuccessful.');
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('status role appears only while Testing across state changes', () => {
        const {rerender} = renderWithContext(<SiteUrlStatus status={SiteUrlStatuses.Idle}/>);
        expect(screen.queryAllByRole('status')).toHaveLength(0);

        rerender(<SiteUrlStatus status={SiteUrlStatuses.Testing}/>);
        expect(screen.getAllByRole('status')).toHaveLength(1);

        rerender(<SiteUrlStatus status={SiteUrlStatuses.Success}/>);
        expect(screen.queryAllByRole('status')).toHaveLength(0);

        rerender(<SiteUrlStatus status={SiteUrlStatuses.Testing}/>);
        expect(screen.getAllByRole('status')).toHaveLength(1);

        rerender(<SiteUrlStatus status={SiteUrlStatuses.Failed}/>);
        expect(screen.queryAllByRole('status')).toHaveLength(0);
    });
});
