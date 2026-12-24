// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H19.T3 edge cases for answering a survey (plan docs/plans/phase-3-h19-surveys-recorder.md §1, §3.3, §3.6, AC .8).

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import SurveyAnswer from './survey_answer';

import * as client from '../client';
import type {Survey, SurveyQuestion} from '../types';

jest.mock('../client', () => ({...jest.requireActual('../client'), answerSurvey: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;

const one: SurveyQuestion = {id: 'q1', text: 'Where?', kind: 'one', options: [{id: 'a', label: 'Park'}, {id: 'b', label: 'Cafe'}]};
const many: SurveyQuestion = {id: 'q2', text: 'Days?', kind: 'many', options: [{id: 'm', label: 'Mon'}, {id: 't', label: 'Tue'}, {id: 'f', label: 'Fri'}]};
const text: SurveyQuestion = {id: 'q3', text: 'Why?', kind: 'text', options: []};

const survey = (over: Partial<Survey> = {}): Survey => ({
    id: 's1',
    team_id: 't',
    title: 'Lunch',
    questions: [one, many, text],
    anonymous: false,
    created_by: 'u1',
    create_at: 1,
    closed_at: 0,
    answer_count: 0,
    answered: false,
    ...over,
});

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

function show(over: Partial<Survey> = {}, authorName = 'Ann') {
    const onAnswered = jest.fn();
    const view = render(
        <SurveyAnswer
            survey={survey(over)}
            authorName={authorName}
            onAnswered={onAnswered}
        />,
    );
    return {onAnswered, ...view};
}

const box = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const pick = (name: string) => fireEvent.click(box(name));
const write = (name: string, value: string) => fireEvent.change(box(name), {target: {value}});
const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const submit = () => button('Submit answers');
const send = () => act(async () => {
    fireEvent.click(submit());
});
const alertText = () => screen.queryByRole('alert')?.textContent;

beforeEach(() => {
    jest.resetAllMocks();
    mocked.answerSurvey.mockResolvedValue(undefined);
});

describe('who sees the name is stated before the first question', () => {
    test.each([
        [true, 'Anonymous: nobody sees who wrote what.', /will see your name/],
        [false, 'Ann will see your name next to your answers.', /[Aa]nonymous/],
    ])('anonymous %s', (anonymous, line, other) => {
        const {container} = show({anonymous});
        for (const note of [screen.getByText(line), screen.getByText('You can\'t change your answer later.')]) {
            expect(note.compareDocumentPosition(container.querySelector('fieldset')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        }
        expect(container.textContent).not.toMatch(other);
    });

    test('an anonymous survey does not mention the author', () => {
        const {container} = show({anonymous: true}, 'Zed');
        expect(container.innerHTML).not.toContain('Zed');
    });
});

test('nothing is picked or written at first, and submitting then sends nothing', () => {
    const {container} = show();
    expect(container.querySelectorAll('input:checked')).toHaveLength(0);
    expect(box('Why?').value).toBe('');
    expect(submit().disabled).toBe(true);
    fireEvent.submit(container.querySelector('form')!);
    expect(mocked.answerSurvey).not.toHaveBeenCalled();
});

describe('screen readers', () => {
    test('each choice question is a group with its text as the name, and holds its own choices', () => {
        show();
        const radios = within(screen.getByRole('group', {name: 'Where?'})).getAllByRole('radio');
        const checkboxes = within(screen.getByRole('group', {name: 'Days?'})).getAllByRole('checkbox');
        expect(radios).toEqual([screen.getByRole('radio', {name: 'Park'}), screen.getByRole('radio', {name: 'Cafe'})]);
        expect(checkboxes).toEqual(['Mon', 'Tue', 'Fri'].map((name) => screen.getByRole('checkbox', {name})));
        expect(screen.getByRole('textbox', {name: 'Why?'}).tagName).toBe('TEXTAREA');
    });

    test('each Clear button names its question by position; only "Pick one" has one', () => {
        show({questions: [text, one, many, {...one, id: 'q4'}]});
        expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Clear question 2', 'Clear question 4', 'Submit answers']);
    });
});

describe('picking', () => {
    test('"Pick one" keeps the last choice, "Pick several" keeps all still ticked', async () => {
        show();
        pick('Park');
        pick('Cafe');
        expect([box('Park').checked, box('Cafe').checked]).toEqual([false, true]);
        pick('Mon');
        pick('Tue');
        pick('Fri');
        pick('Tue');
        expect(['Mon', 'Tue', 'Fri'].map((n) => box(n).checked)).toEqual([true, false, true]);
        await send();
        expect(mocked.answerSurvey.mock.calls).toEqual([['s1', {q1: ['b'], q2: ['m', 'f']}]]);
    });

    test('questions with equal texts and labels, also in two surveys on one page, stay apart', () => {
        const twins = {questions: [one, {...one, id: 'q9', options: [{id: 'c', label: 'Park'}, {id: 'd', label: 'Cafe'}]}, text, {...text, id: 'q8'}]};
        show(twins);
        show(twins);
        const parks = screen.getAllByLabelText('Park') as HTMLInputElement[];
        parks.forEach((el) => fireEvent.click(el));
        expect(parks.map((el) => el.checked)).toEqual([true, true, true, true]);
        expect(new Set(parks.map((el) => el.name)).size).toBe(4);
        const areas = screen.getAllByLabelText('Why?') as HTMLTextAreaElement[];
        expect(new Set(areas.map((el) => el.id)).size).toBe(4);
        fireEvent.change(areas[1], {target: {value: 'x'}});
        expect(areas.map((el) => el.value)).toEqual(['', 'x', '', '']);
    });

    test('Clear is off until something is picked, empties only its question and moves focus to its first choice', async () => {
        show({questions: [one, {...one, id: 'q9', text: 'Then?', options: [{id: 'c', label: 'Bar'}, {id: 'd', label: 'Home'}]}]});
        expect([button('Clear question 1').disabled, button('Clear question 2').disabled]).toEqual([true, true]);
        pick('Cafe');
        pick('Home');
        button('Clear question 2').focus();
        fireEvent.click(button('Clear question 2'));
        expect(document.activeElement).toBe(box('Bar'));
        expect([box('Bar').checked, box('Home').checked, box('Cafe').checked]).toEqual([false, false, true]);
        expect(button('Clear question 2').disabled).toBe(true);
        expect(mocked.answerSurvey).not.toHaveBeenCalled();
        await send();
        expect(mocked.answerSurvey.mock.calls).toEqual([['s1', {q1: ['b']}]]);
    });
});

test('submit follows each kind of answer on and off again', () => {
    show();
    const states: boolean[] = [];
    const note = () => states.push(!submit().disabled);
    pick('Park');
    note();
    fireEvent.click(button('Clear question 1'));
    note();
    pick('Mon');
    note();
    pick('Mon');
    note();
    write('Why?', ' \n\t ');
    note();
    write('Why?', ' x ');
    note();
    write('Why?', '');
    note();
    expect(states).toEqual([true, false, true, false, false, true, false]);
});

describe('what is sent', () => {
    test('skipped, cleared, unticked and blank questions are left out', async () => {
        show({questions: [one, many, text, {...text, id: 'q4', text: 'Else?'}]});
        pick('Park');
        fireEvent.click(button('Clear question 1'));
        pick('Mon');
        pick('Mon');
        write('Why?', ' \n ');
        write('Else?', 'x');
        await send();
        expect(mocked.answerSurvey.mock.calls).toEqual([['s1', {q4: ['x']}]]);
    });

    test('a text goes out as written, with spaces, line breaks and markup', async () => {
        show();
        write('Why?', '  a\n\n<b>"é"</b>  ');
        await send();
        expect(mocked.answerSurvey.mock.calls).toEqual([['s1', {q3: ['  a\n\n<b>"é"</b>  ']}]]);
    });

    test('1,000 characters fit and the box takes no more', async () => {
        show();
        expect((screen.getByLabelText('Why?') as HTMLTextAreaElement).maxLength).toBe(1000);
        write('Why?', 'x'.repeat(1000));
        await send();
        expect(mocked.answerSurvey.mock.calls[0][1].q3[0]).toHaveLength(1000);
    });
});

describe('sending', () => {
    test('two submits in the same tick send once; the button stays off and the parent hears only after the reply', async () => {
        const reply = deferred<void>();
        mocked.answerSurvey.mockReturnValue(reply.promise);
        const {onAnswered, container} = show();
        pick('Park');
        const form = container.querySelector('form')!;
        act(() => {
            form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
            form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
        });
        fireEvent.submit(form);
        expect(mocked.answerSurvey).toHaveBeenCalledTimes(1);
        expect(submit().disabled).toBe(true);
        expect(onAnswered).not.toHaveBeenCalled();
        await act(async () => reply.resolve());
        expect(onAnswered).toHaveBeenCalledTimes(1);
        expect(alertText()).toBeUndefined();

        // Until the parent has refetched, a late click must not answer again.
        fireEvent.submit(form);
        expect(mocked.answerSurvey).toHaveBeenCalledTimes(1);
    });

    test.each([
        ['400', new client.ApiError('answers must be at most 16384 bytes in total', 400), 'answers must be at most 16384 bytes in total'],
        ['403', new client.ApiError('not a member', 403), 'not a member'],
        ['404', new client.ApiError('not found', 404), 'not found'],
        ['500', new client.ApiError('internal error', 500), 'internal error'],
        ['network failure', new TypeError('Failed to fetch'), 'Failed to fetch'],
        ['empty message', new Error(''), 'Something went wrong'],
        ['non-error', 'boom', 'Something went wrong'],
    ])('a %s shows, keeps the input, does not refetch, and the next try sends the same', async (_name, err, message) => {
        mocked.answerSurvey.mockRejectedValueOnce(err);
        const {onAnswered} = show();
        pick('Cafe');
        pick('Fri');
        write('Why?', ' sun ');
        await send();
        expect(alertText()).toBe(message);
        expect(onAnswered).not.toHaveBeenCalled();
        expect([box('Cafe').checked, box('Fri').checked, box('Why?').value]).toEqual([true, true, ' sun ']);
        expect(submit().disabled).toBe(false);

        const retry = deferred<void>();
        mocked.answerSurvey.mockReturnValue(retry.promise);
        await send();
        expect(alertText()).toBeUndefined();
        await act(async () => retry.resolve());
        expect(mocked.answerSurvey.mock.calls[1]).toEqual(mocked.answerSurvey.mock.calls[0]);
        expect(onAnswered).toHaveBeenCalledTimes(1);
    });

    test('a 409 for a survey closed meanwhile shows why, refetches once and keeps the input until then', async () => {
        const reply = deferred<void>();
        mocked.answerSurvey.mockReturnValue(reply.promise);
        const {onAnswered} = show();
        pick('Park');
        write('Why?', 'long text');
        await send();
        expect(onAnswered).not.toHaveBeenCalled();
        await act(async () => reply.reject(new client.ApiError('survey is closed', 409)));
        expect(onAnswered).toHaveBeenCalledTimes(1);
        expect(alertText()).toBe('survey is closed');
        expect([box('Park').checked, box('Why?').value]).toEqual([true, 'long text']);
    });
});

test('script-like texts stay text, and line breaks in a question are kept', () => {
    const script = '<img src=x onerror=alert(1)>';
    const lines = 'first\n  second';
    const {container} = show({questions: [{...one, text: lines, options: [{id: 'a', label: script}]}, {...text, text: script}, {...text, id: 'q4', text: lines}]}, script);
    expect(container.querySelector('img, script')).toBeNull();
    screen.getByText(`${script} will see your name next to your answers.`);
    screen.getByRole('radio', {name: script});
    screen.getByRole('textbox', {name: script});
    const shown = [...container.querySelectorAll<HTMLElement>('legend, label')].filter((el) => el.textContent === lines);
    expect(shown.map((el) => [el.tagName, el.style.whiteSpace])).toEqual([['LEGEND', 'pre-wrap'], ['LABEL', 'pre-wrap']]);
});
