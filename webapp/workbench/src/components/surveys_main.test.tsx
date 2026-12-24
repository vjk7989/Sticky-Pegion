// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import SurveysMain from './surveys_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import type {Survey} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listSurveys: jest.fn(),
    getSurvey: jest.fn(),
    getSurveyResults: jest.fn(),
    closeSurvey: jest.fn(),
    deleteSurvey: jest.fn(),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const survey = (extra: Partial<Survey> = {}): Survey => ({id: 's1', team_id: 't', title: 'Lunch', questions: [{id: 'q', text: 'Why?', kind: 'text', options: []}], anonymous: false, created_by: 'u1', create_at: 1, closed_at: 0, answer_count: 1, answered: false, ...extra});
const host = (me: string) => ({entities: {teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}}, users: {currentUserId: me, profiles: {}}}});
const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const buttons = () => screen.getAllByRole('button').map((b) => b.textContent);

async function show(me: string, admin = false) {
    const state = host(me);
    setHostStore({getState: () => state, subscribe: () => () => {}});
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: admin});
    render(<SurveysMain/>);
    await act(async () => {});
}

beforeEach(() => {
    jest.resetAllMocks();
    window.history.replaceState(null, '', '/loft/surveys');
    mocked.listTeamUsers.mockResolvedValue([{id: 'u1', username: 'ann', first_name: '', last_name: '', nickname: '', position: ''}]);
    mocked.listDepartments.mockResolvedValue([]);
    mocked.listSurveys.mockResolvedValue([survey({answered: true})]);
    mocked.getSurvey.mockResolvedValue(survey());
    mocked.getSurveyResults.mockResolvedValue({answer_count: 1, hidden: 'open', questions: []});
});
afterEach(() => setHostStore(null));

test('lists a survey, and a failed link is retried by clicking it again', async () => {
    mocked.getSurvey.mockRejectedValueOnce(new client.ApiError('nope', 404)).mockResolvedValue(survey());
    await show('u2');
    screen.getByText('ann · Open · Named · 1 answer · Answered');
    click('Lunch');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('This survey no longer exists.'));
    click('Lunch');
    await screen.findByLabelText('Why?');
    screen.getByText('ann will see your name next to your answers.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(window.location.search).toBe('?survey=s1');
    expect(buttons()).not.toContain('Delete survey');
    expect(mocked.getSurveyResults).not.toHaveBeenCalled();
});

test('the author sees results, and closing asks first and fetches them again', async () => {
    window.history.replaceState(null, '', '/loft/surveys?survey=s1');
    mocked.closeSurvey.mockResolvedValue(survey({closed_at: 9}));
    await show('u1');
    await screen.findByText('Results appear after you close the survey.');
    screen.getByRole('button', {name: 'Share'});
    click('Close survey');
    screen.getByText('Close this survey? This can\'t be undone.');
    expect(mocked.closeSurvey).not.toHaveBeenCalled();
    mocked.getSurvey.mockResolvedValue(survey({closed_at: 9}));
    mocked.getSurveyResults.mockResolvedValue({answer_count: 1, hidden: 'few', questions: []});
    click('Confirm close');
    await screen.findByText('Too few answers to show without revealing who wrote them.');
    screen.getByText('This survey is closed.');
    expect(screen.queryByRole('button', {name: 'Share'})).toBeNull();
});

test('a team admin can delete after confirming and gets no results', async () => {
    window.history.replaceState(null, '', '/loft/surveys?survey=s1');
    mocked.deleteSurvey.mockResolvedValue(undefined);
    await show('u2', true);
    await screen.findByRole('button', {name: 'Delete survey'});
    screen.getByRole('button', {name: 'Close survey'});
    expect(screen.queryByText('Results')).toBeNull();
    expect(mocked.getSurveyResults).not.toHaveBeenCalled();
    click('Delete survey');
    expect(mocked.deleteSurvey).not.toHaveBeenCalled();
    mocked.listSurveys.mockResolvedValue([]);
    click('Confirm delete');
    await screen.findByText('No surveys yet. Create the first one.');
    expect(window.location.search).toBe('');
});
