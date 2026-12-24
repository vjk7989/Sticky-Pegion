// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import SurveyAnswer from './survey_answer';

import * as client from '../client';
import type {Survey} from '../types';

jest.mock('../client', () => ({...jest.requireActual('../client'), answerSurvey: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;

const survey: Survey = {
    id: 's1',
    team_id: 't',
    title: 'Lunch',
    questions: [
        {id: 'q1', text: 'Where?', kind: 'one', options: [{id: 'a', label: 'Park'}, {id: 'b', label: 'Cafe'}]},
        {id: 'q2', text: 'Days?', kind: 'many', options: [{id: 'm', label: 'Mon'}, {id: 'f', label: 'Fri'}]},
        {id: 'q3', text: 'Why?', kind: 'text', options: []},
    ],
    anonymous: false,
    created_by: 'u1',
    create_at: 1,
    closed_at: 0,
    answer_count: 0,
    answered: false,
};

test('states who sees the name, sends only answered questions once, and keeps input on a 409', async () => {
    mocked.answerSurvey.mockRejectedValueOnce(new client.ApiError('you have already answered', 409)).mockResolvedValue(undefined);
    const onAnswered = jest.fn();
    render(
        <SurveyAnswer
            survey={survey}
            authorName='Ann'
            onAnswered={onAnswered}
        />,
    );
    screen.getByText('Ann will see your name next to your answers.');
    screen.getByText('You can\'t change your answer later.');
    const submit = screen.getByRole('button', {name: 'Submit answers'}) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Why?'), {target: {value: '   '}});
    fireEvent.click(screen.getByLabelText('Park'));
    fireEvent.click(screen.getByRole('button', {name: 'Clear question 1'}));
    expect(submit.disabled).toBe(true);

    fireEvent.click(screen.getByLabelText('Fri'));
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('you have already answered'));
    expect(mocked.answerSurvey.mock.calls).toEqual([['s1', {q2: ['f']}]]);
    expect(onAnswered).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText('Fri') as HTMLInputElement).checked).toBe(true);
});
