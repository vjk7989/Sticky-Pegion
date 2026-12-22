// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import {QaView} from './qa_view';

import type {Project, Status} from '../types';

jest.mock('./qa_cases', () => ({
    QaCases: ({project}: {project: {id: string}}) => <p>{`cases ${project.id}`}</p>,
}));
jest.mock('./qa_runs', () => ({
    QaRuns: ({project, statuses}: {project: {id: string}; statuses: unknown[]}) => <p>{`runs ${project.id} ${statuses.length}`}</p>,
}));

const pressed = (name: string) => screen.getByRole('button', {name}).getAttribute('aria-pressed');

test('defaults to Cases and toggles to Runs and back', () => {
    render(
        <QaView
            project={{id: 'p1'} as Project}
            statuses={[{id: 's1'} as Status]}
        />,
    );
    expect(screen.getByText('cases p1')).toBeTruthy();
    expect([pressed('Cases'), pressed('Runs')]).toEqual(['true', 'false']);

    fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
    expect(screen.getByText('runs p1 1')).toBeTruthy();
    expect(screen.queryByText('cases p1')).toBeNull();
    expect([pressed('Cases'), pressed('Runs')]).toEqual(['false', 'true']);

    fireEvent.click(screen.getByRole('button', {name: 'Cases'}));
    expect(screen.getByText('cases p1')).toBeTruthy();
    expect(screen.queryByText('runs p1 1')).toBeNull();
});
