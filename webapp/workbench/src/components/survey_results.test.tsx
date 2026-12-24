// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render, screen} from '@testing-library/react';
import React from 'react';

import SurveyResultsView from './survey_results';

import type {SurveyResults, TeamUser} from '../types';

const users = [{id: 'u1', username: 'ann', first_name: '', last_name: '', nickname: '', position: ''}] as TeamUser[];
const results = (extra: Partial<SurveyResults>): SurveyResults => ({answer_count: 0, hidden: '', questions: [], ...extra});

const show = (r: SurveyResults) => render(
    <SurveyResultsView
        results={r}
        users={users}
    />,
);

test('both hidden states show their text', () => {
    const {unmount} = show(results({hidden: 'open', answer_count: 1}));
    screen.getByText('Results appear after you close the survey.');
    screen.getByText('1 answer');
    unmount();
    show(results({hidden: 'few'}));
    screen.getByText('Too few answers to show without revealing who wrote them.');
});

test('shows counts, percentages and names; zero answers never show NaN', () => {
    const question = {id: 'q', text: 'Where?', kind: 'one' as const, texts: []};
    const {unmount} = show(results({answer_count: 3, questions: [{...question, options: [{id: 'a', label: 'Park', count: 2, user_ids: ['u1', 'gone']}]}]}));
    screen.getByText('Percentages are of 3 answers.');
    screen.getByText('2 (67%)');
    screen.getByText('ann, Former member');
    unmount();
    show(results({questions: [{...question, options: [{id: 'a', label: 'Park', count: 0}]}]}));
    screen.getByText('0 (0%)');
    expect(document.body.textContent).not.toMatch(/NaN|Former member/);
});
