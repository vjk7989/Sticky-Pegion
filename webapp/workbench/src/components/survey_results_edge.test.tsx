// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H19.T3 edge cases for the survey results (plan docs/plans/phase-3-h19-surveys-recorder.md §1, §3.3, §3.6, AC .8).

import {render, screen, within} from '@testing-library/react';
import React from 'react';

import SurveyResultsView from './survey_results';

import type {SurveyResults, TeamUser} from '../types';

type Question = SurveyResults['questions'][number];
type Option = Question['options'][number];

const user = (id: string, over: Partial<TeamUser> = {}): TeamUser => ({id, username: id, first_name: '', last_name: '', nickname: '', position: '', ...over});
const option = (id: string, label: string, count: number, userIds?: string[]): Option => ({id, label, count, ...(userIds ? {user_ids: userIds} : {})});
const choice = (options: Option[], over: Partial<Question> = {}): Question => ({id: 'q1', text: 'Where?', kind: 'one', options, texts: [], ...over});
const text = (texts: Question['texts'], over: Partial<Question> = {}): Question => ({id: 'q2', text: 'Why?', kind: 'text', options: [], texts, ...over});

const users = [
    user('u1', {first_name: 'Ann', last_name: 'Lee'}),
    user('u2', {first_name: 'Ann', last_name: 'Lee'}),
    user('u3', {nickname: 'Bobby'}),
    user('u4', {username: 'carl'}),
];

const show = (answerCount: number, questions: Question[], hidden: SurveyResults['hidden'] = '', people = users) => render(
    <SurveyResultsView
        results={{answer_count: answerCount, hidden, questions}}
        users={people}
    />,
);
const items = () => screen.getAllByRole('listitem').map((li) => li.textContent);
const percentages = () => items().map((t) => Number((/\((\d+)%\)/).exec(t!)![1]));
const bars = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[aria-hidden="true"] > div')].map((el) => el.style.width);

describe('hidden results', () => {
    test.each([[0, '0 answers'], [1, '1 answer'], [2, '2 answers'], [1000, '1000 answers']])('open with %d shows only the reason and the count', (n, count) => {
        const {container} = show(n, [], 'open');
        expect(container.textContent).toBe(`Results appear after you close the survey.${count}`);
    });

    test('few shows only the reason', () => {
        const {container} = show(2, [], 'few');
        expect(container.textContent).toBe('Too few answers to show without revealing who wrote them.');
    });

    test.each(['open', 'few'] as const)('%s shows no question, vote or text even if some arrive', (hidden) => {
        const {container} = show(2, [choice([option('a', 'Park', 2, ['u1'])]), text([{text: 'secret', user_id: 'u3'}])], hidden);
        expect(container.textContent).not.toMatch(/Where|Why|Park|secret|Ann|Bobby|%/);
        expect(screen.queryByRole('listitem')).toBeNull();
    });
});

describe('percentages', () => {
    test.each([
        ['1 and 2 of 3 are rounded', 3, [1, 2], [33, 67]],
        ['halves go up', 8, [1, 7], [13, 88]],
        ['no vote is 0 and all votes are 100', 4, [0, 4], [0, 100]],
        ['1 of 1000 rounds to 0, 999 of 1000 to 100', 1000, [1, 999], [0, 100]],
        ['a question that some skipped counts everyone who answered the survey', 4, [1, 1], [25, 25]],
        ['nobody answered', 0, [0, 0], [0, 0]],
    ])('%s', (_name, total, counts, expected) => {
        const {container} = show(total, [choice(counts.map((n, i) => option(`o${i}`, `L${i}`, n)))]);
        expect(items()).toEqual(counts.map((n, i) => `L${i}${n} (${expected[i]}%)`));
        expect(bars(container)).toEqual(expected.map((n) => `${n}%`));
        screen.getByText(`Percentages are of ${total} answers.`);
        expect(container.textContent).not.toMatch(/NaN|Infinity/);
    });

    test('"Pick several" can add up to more than 100, but no option does', () => {
        show(3, [choice([option('a', 'Mon', 3), option('b', 'Tue', 2), option('c', 'Wed', 3)], {kind: 'many'})]);
        expect(percentages()).toEqual([100, 67, 100]);
    });

    test('one answer is not "1 answers"', () => {
        show(1, [choice([option('a', 'Park', 1)])]);
        screen.getByText('Percentages are of 1 answer.');
    });
});

test('questions, options and texts keep the order of the reply, each under its own heading', () => {
    show(3, [
        text([{text: 'zebra'}, {text: 'apple'}, {text: 'zebra'}]),
        choice([option('b', 'Low', 1), option('a', 'High', 2)]),
        text([], {id: 'q3', text: 'Else?'}),
        choice([option('c', 'None', 0)], {id: 'q4', text: 'Unpicked?', kind: 'many'}),
    ]);
    const sections = screen.getAllByRole('heading').map((h) => [h.textContent, ...within(h.parentElement!).queryAllByRole('listitem').map((li) => li.textContent)]);
    expect(sections).toEqual([
        ['Why?', 'zebra', 'apple', 'zebra'],
        ['Where?', 'Low1 (33%)', 'High2 (67%)'],
        ['Else?'],
        ['Unpicked?', 'None0 (0%)'],
    ]);
    expect(screen.getAllByText('No text answers.').map((el) => el.parentElement!.firstElementChild!.textContent)).toEqual(['Else?']);
});

describe('names of a named survey', () => {
    test('two people with one name are both listed, and people who left are "Former member"', () => {
        show(5, [
            choice([option('a', 'Park', 5, ['u1', 'gone', 'u2', 'u3', 'u4']), option('b', 'Cafe', 0), option('c', 'Pub', 0, [])]),
            text([{text: 'sun', user_id: 'u2'}, {text: 'rain', user_id: 'gone'}, {text: 'sun', user_id: 'u1'}]),
        ]);
        expect(items()).toEqual([
            'Park5 (100%)Ann Lee, Former member, Ann Lee, Bobby, carl',
            'Cafe0 (0%)',
            'Pub0 (0%)',
            'sunAnn Lee',
            'rainFormer member',
            'sunAnn Lee',
        ]);
    });

    test('without any known people nobody disappears and no raw id shows', () => {
        const {container} = show(2, [choice([option('a', 'Park', 2, ['u1', 'u2'])])], '', []);
        screen.getByText('Former member, Former member');
        expect(container.textContent).not.toMatch(/u1|u2/);
    });
});

test('an anonymous survey shows no name and no placeholder anywhere', () => {
    const {container} = show(3, [choice([option('a', 'Park', 2), option('b', 'Cafe', 1)]), text([{text: 'one'}, {text: 'two', user_id: ''}])]);
    expect(container.textContent).toBe('Percentages are of 3 answers.Where?Park2 (67%)Cafe1 (33%)Why?onetwo');
    expect(container.innerHTML).not.toMatch(/Former|member|unknown|anonym|undefined|Ann|Bobby|carl/i);
});

test('script-like texts stay text and line breaks are kept', () => {
    const script = '<img src=x onerror=alert(1)>';
    const lines = 'first\n  second\n\nthird';
    const {container} = show(1, [
        choice([option('a', script, 1, ['x'])], {text: script}),
        text([{text: lines, user_id: 'x'}, {text: '<script>1</script>'}], {text: lines}),
    ], '', [user('x', {username: script})]);
    expect(container.querySelector('img, script')).toBeNull();
    expect(screen.getAllByText(script)).toHaveLength(4);
    screen.getByText('<script>1</script>');
    const shown = [...container.querySelectorAll<HTMLElement>('*')].filter((el) => el.children.length === 0 && el.textContent === lines);
    expect(shown.map((el) => el.style.whiteSpace)).toEqual(['pre-wrap', 'pre-wrap']);
});
