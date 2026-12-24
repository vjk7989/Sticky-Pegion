// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import SurveyForm from './survey_form';

import * as client from '../client';
import type {Survey} from '../types';

jest.mock('../client', () => ({createSurvey: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;

const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const type = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), {target: {value}});
const publish = () => click('Publish and notify team');
const alert = () => screen.getByRole('alert').textContent;

function show() {
    const onSaved = jest.fn();
    render(
        <SurveyForm
            teamId='t'
            onSaved={onSaved}
            onClose={jest.fn()}
        />,
    );
    return onSaved;
}

beforeEach(() => jest.resetAllMocks());

test('blocks an incomplete survey, keeps input after a server error, then publishes once', async () => {
    const saved = {id: 's1'} as Survey;
    mocked.createSurvey.mockRejectedValueOnce(new Error('the team has too many surveys')).mockResolvedValue(saved);
    const onSaved = show();
    screen.getByText('Only you will see the results');
    screen.getByText('A published survey cannot be edited');
    screen.getByText('Everyone in this team gets an Inbox notice when you publish. You can also share it in a channel next.');

    publish();
    expect(alert()).toBe('Enter a title for the survey.');
    type('Title', 'Lunch');
    publish();
    expect(alert()).toBe('Every question needs text.');
    type('Question 1 text', 'Where?');
    type('Question 1 option 1', 'Park');
    publish();
    expect(alert()).toBe('Question 1 needs at least 2 options.');
    type('Question 1 option 2', ' park ');
    publish();
    expect(alert()).toBe('Question 1 has the same option twice.');
    type('Question 1 option 2', 'Cafe');
    publish();
    expect(alert()).toBe('Choose named or anonymous.');
    expect(mocked.createSurvey).not.toHaveBeenCalled();

    click('Add question');
    type('Question 2 text', 'Why?');
    type('Question 2 kind', 'text');
    expect(screen.queryByLabelText('Question 2 option 1')).toBeNull();
    fireEvent.click(screen.getByLabelText('Anonymous'));
    publish();
    await waitFor(() => expect(alert()).toBe('the team has too many surveys'));
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Lunch');

    publish();
    publish();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(mocked.createSurvey).toHaveBeenCalledTimes(2);
    expect(mocked.createSurvey).toHaveBeenLastCalledWith('t', {
        title: 'Lunch',
        anonymous: true,
        questions: [
            {text: 'Where?', kind: 'one', options: [{label: 'Park'}, {label: 'Cafe'}]},
            {text: 'Why?', kind: 'text'},
        ],
    });
});

test('a survey without questions is blocked in the browser', () => {
    show();
    type('Title', 'Lunch');
    fireEvent.click(screen.getByLabelText('Named'));
    click('Remove question 1');
    publish();
    expect(alert()).toBe('Add at least one question.');
    expect(mocked.createSurvey).not.toHaveBeenCalled();
});
