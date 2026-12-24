// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H19.T3 edge cases for the survey form (plan docs/plans/phase-3-h19-surveys-recorder.md §3.2, §3.6, AC .7).

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import SurveyForm from './survey_form';

import * as client from '../client';
import type {Survey} from '../types';

jest.mock('../client', () => ({...jest.requireActual('../client'), createSurvey: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;

const PUBLISH = 'Publish and notify team';
const saved = {id: 's1'} as Survey;

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

function show() {
    const onSaved = jest.fn();
    const onClose = jest.fn();
    const view = render(
        <SurveyForm
            teamId='t1'
            onSaved={onSaved}
            onClose={onClose}
        />,
    );
    return {onSaved, onClose, ...view};
}

const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const input = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(input(name), {target: {value}});
const click = (name: string) => fireEvent.click(button(name));
const choose = (name: 'Named' | 'Anonymous') => fireEvent.click(input(name));
const publish = () => act(async () => {
    fireEvent.click(button(PUBLISH));
});
const values = (name: RegExp) => screen.queryAllByLabelText(name).map((el) => (el as HTMLInputElement).value);
const texts = () => values(/^Question \d+ text$/);
const kinds = () => values(/^Question \d+ kind$/);
const options = (n: number) => values(new RegExp(`^Question ${n} option \\d+$`));
const focused = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim();
const alertText = () => screen.queryByRole('alert')?.textContent;
const sent = () => mocked.createSurvey.mock.calls.map(([, body]) => body);

// Fills question n, which must exist, as a choice question.
const fill = (n: number, text: string, ...labels: string[]) => {
    type(`Question ${n} text`, text);
    labels.forEach((label, i) => type(`Question ${n} option ${i + 1}`, label));
};

// A form that can be published: one question "Where?" with "Park" and "Cafe".
function ready() {
    const view = show();
    type('Title', 'Lunch');
    fill(1, 'Where?', 'Park', 'Cafe');
    choose('Named');
    return view;
}

beforeEach(() => {
    jest.resetAllMocks();
    mocked.createSurvey.mockResolvedValue(saved);
});

describe('the fixed texts', () => {
    const LINES = [
        'Only you will see the results',
        'A published survey cannot be edited',
        'Everyone in this team gets an Inbox notice when you publish. You can also share it in a channel next.',
    ];

    test('are visible before anything is typed, with the notice directly above the buttons', () => {
        const {container} = show();
        for (const line of LINES) {
            for (let el: HTMLElement | null = screen.getByText(line); el; el = el.parentElement) {
                const style = getComputedStyle(el);
                expect([line, style.display === 'none', style.visibility === 'hidden', el.hidden, el.getAttribute('aria-hidden')]).toEqual([line, false, false, false, null]);
            }
        }
        expect(screen.getByText(LINES[2]).nextElementSibling!.contains(button(PUBLISH))).toBe(true);
        expect(container.querySelector('[type="submit"]')!.textContent).toBe(PUBLISH);
        expect(alertText()).toBeUndefined();
    });

    test('stay, and the notice stays directly above the buttons, while an error shows', async () => {
        show();
        await publish();
        expect(alertText()).toBeTruthy();
        LINES.forEach((line) => screen.getByText(line));
        expect(screen.getByText(LINES[2]).nextElementSibling!.contains(button(PUBLISH))).toBe(true);
    });

    test('neither named nor anonymous is preselected, and each says what it means', () => {
        show();
        const radios = screen.getAllByRole('radio') as HTMLInputElement[];
        expect(radios.map((r) => r.checked)).toEqual([false, false]);
        expect(radios.map((r) => document.getElementById(r.getAttribute('aria-describedby')!)!.textContent)).toEqual([
            'You see who answered what.',
            'Results appear only after closing and with at least 3 answers.',
        ]);
        expect(screen.getByRole('group', {name: 'Named or anonymous'}).contains(radios[1])).toBe(true);
        choose('Named');
        choose('Anonymous');
        expect(radios.map((r) => r.checked)).toEqual([false, true]);
    });

    test('the kinds are offered by name, and the dialog by its heading', () => {
        show();
        expect([...(screen.getByLabelText('Question 1 kind') as HTMLSelectElement).options].map((o) => [o.value, o.text])).toEqual([['one', 'Pick one'], ['many', 'Pick several'], ['text', 'Text']]);
        expect(screen.getByRole('dialog', {name: 'New survey'}).getAttribute('aria-modal')).toBe('true');
    });
});

describe('what is sent', () => {
    test('all three kinds, untrimmed, without the spare empty options or any id', async () => {
        const {onSaved} = show();
        type('Title', ' Lunch ');
        fill(1, ' Where? ', '', ' Park ');
        click('Add option to question Where?');
        type('Question 1 option 3', 'Cafe');
        click('Add option to question Where?');
        type('Question 1 option 4', '   ');
        click('Add question');
        fill(2, 'Days?', 'Mon', 'Tue');
        type('Question 2 kind', 'many');
        click('Add question');
        type('Question 3 text', '<b>Why?</b> ');
        type('Question 3 kind', 'text');
        choose('Named');
        await publish();
        expect(mocked.createSurvey.mock.calls).toEqual([['t1', {
            title: ' Lunch ',
            anonymous: false,
            questions: [
                {text: ' Where? ', kind: 'one', options: [{label: ' Park '}, {label: 'Cafe'}]},
                {text: 'Days?', kind: 'many', options: [{label: 'Mon'}, {label: 'Tue'}]},
                {text: '<b>Why?</b> ', kind: 'text'},
            ],
        }]]);

        // The server refuses unknown keys, and toEqual would not see an undefined one.
        expect(sent()[0].questions.map((q) => Object.keys(q))).toEqual([['text', 'kind', 'options'], ['text', 'kind', 'options'], ['text', 'kind']]);
        expect(onSaved.mock.calls).toEqual([[saved]]);
    });

    test('the last choice of named or anonymous counts', async () => {
        ready();
        choose('Anonymous');
        choose('Named');
        choose('Anonymous');
        await publish();
        expect(sent()[0].anonymous).toBe(true);
    });

    test('equal options in different questions, and equal questions, are fine', async () => {
        ready();
        click('Add question');
        fill(2, 'Where?', 'Park', 'Cafe');
        await publish();
        expect(sent()[0].questions).toHaveLength(2);
    });
});

describe('an incomplete survey is not sent and says what is missing', () => {
    test.each<[string, () => void, string]>([
        ['a title of spaces', () => type('Title', '  '), 'Enter a title for the survey.'],
        ['a question of spaces', () => type('Question 1 text', ' \t'), 'Every question needs text.'],
        ['a later question without text', () => click('Add question'), 'Every question needs text.'],
        ['a later text question without text', () => {
            click('Add question');
            type('Question 2 kind', 'text');
        }, 'Every question needs text.'],
        ['one option and one of spaces', () => type('Question 1 option 2', '  '), 'Question 1 needs at least 2 options.'],
        ['no options left', () => {
            click('Remove option Park from question Where?');
            click('Remove option Cafe from question Where?');
        }, 'Question 1 needs at least 2 options.'],
        ['a later question with one option', () => {
            click('Add question');
            fill(2, 'Days?', 'Mon');
            type('Question 2 kind', 'many');
        }, 'Question 2 needs at least 2 options.'],
        ['equal options apart from case and spaces, not next to each other', () => {
            click('Add option to question Where?');
            type('Question 1 option 3', ' PARK ');
        }, 'Question 1 has the same option twice.'],
        ['equal options in "Pick several"', () => {
            type('Question 1 kind', 'many');
            type('Question 1 option 2', 'Park');
        }, 'Question 1 has the same option twice.'],
    ])('%s', async (_name, spoil, message) => {
        const {onSaved} = ready();
        spoil();
        await publish();
        expect(alertText()).toBe(message);
        expect(mocked.createSurvey).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
        expect(button(PUBLISH).disabled).toBe(false);
    });

    test('named or anonymous is asked for, and the message goes once it is chosen', async () => {
        show();
        type('Title', 'Lunch');
        fill(1, 'Where?', 'Park', 'Cafe');
        await publish();
        expect(alertText()).toBe('Choose named or anonymous.');
        expect(mocked.createSurvey).not.toHaveBeenCalled();
        choose('Named');
        await publish();
        expect(alertText()).toBeUndefined();
        expect(mocked.createSurvey).toHaveBeenCalledTimes(1);
    });

    // The server's 1-20 questions rule: whoever refuses it, the author sees a message and keeps the form.
    test('a survey without questions is refused with a message', async () => {
        mocked.createSurvey.mockRejectedValue(new client.ApiError('questions must hold 1-20 entries', 400));
        const {onSaved} = ready();
        click('Remove question Where?');
        await publish();
        expect(alertText()).toBeTruthy();
        expect(onSaved).not.toHaveBeenCalled();
        expect(input('Title').value).toBe('Lunch');
        click('Add question');
        expect(options(1)).toEqual(['', '']);
    });
});

describe('limits', () => {
    test('texts take 128, 255 and 128 characters', () => {
        show();
        expect(['Title', 'Question 1 text', 'Question 1 option 1'].map((n) => input(n).maxLength)).toEqual([128, 255, 128]);
    });

    test('20 questions, not 21; removing one allows one more', async () => {
        ready();
        type('Question 1 kind', 'text');
        for (let n = 2; n <= 20; n++) {
            expect(button('Add question').disabled).toBe(false);
            click('Add question');
            type(`Question ${n} text`, `Q-${n}`);
            type(`Question ${n} kind`, 'text');
        }
        expect(button('Add question').disabled).toBe(true);
        click('Add question');
        expect(texts()).toHaveLength(20);
        await publish();
        expect(sent()[0].questions.map((q) => q.text)).toEqual(['Where?', ...Array.from({length: 19}, (_, i) => `Q-${i + 2}`)]);
    });

    test('removing one of 20 questions turns Add question on again', () => {
        show();
        for (let n = 2; n <= 20; n++) {
            click('Add question');
        }
        click('Remove question 7');
        expect(button('Add question').disabled).toBe(false);
        expect(texts()).toHaveLength(19);
    });

    test('20 options per question, not 21, and another question has its own 20', async () => {
        ready();
        for (let n = 3; n <= 20; n++) {
            expect(button('Add option to question Where?').disabled).toBe(false);
            click('Add option to question Where?');
            type(`Question 1 option ${n}`, `O-${n}`);
        }
        expect(button('Add option to question Where?').disabled).toBe(true);
        click('Add option to question Where?');
        expect(options(1)).toHaveLength(20);
        click('Add question');
        expect(button('Add option to question 2').disabled).toBe(false);
        click('Remove question 2');
        await publish();
        expect(sent()[0].questions[0].options).toHaveLength(20);
    });
});

describe('switching kinds', () => {
    test('one and several share the options; text drops them, and going back starts with two empty ones', async () => {
        ready();
        type('Question 1 kind', 'many');
        expect(options(1)).toEqual(['Park', 'Cafe']);
        type('Question 1 kind', 'one');
        expect(options(1)).toEqual(['Park', 'Cafe']);
        type('Question 1 kind', 'text');
        expect(options(1)).toEqual([]);
        expect(screen.queryByRole('button', {name: /option/})).toBeNull();
        type('Question 1 kind', 'many');
        expect(options(1)).toEqual(['', '']);
        expect(input('Question 1 text').value).toBe('Where?');
        await publish();
        expect(alertText()).toBe('Question 1 needs at least 2 options.');
        type('Question 1 kind', 'text');
        await publish();
        expect(sent()[0].questions).toEqual([{text: 'Where?', kind: 'text'}]);
    });

    test('changes only its own question', () => {
        ready();
        click('Add question');
        fill(2, 'Days?', 'Mon', 'Tue');
        type('Question 2 kind', 'text');
        expect([kinds(), options(1), options(2)]).toEqual([['one', 'text'], ['Park', 'Cafe'], []]);
    });
});

describe('add, remove and move', () => {
    function three() {
        const view = ready();
        click('Add question');
        fill(2, 'Days?', 'Mon', 'Tue');
        type('Question 2 kind', 'many');
        click('Add question');
        type('Question 3 text', 'Why?');
        type('Question 3 kind', 'text');
        return view;
    }

    test('a moved question takes its kind and options along, and is sent in the order shown', async () => {
        three();
        click('Move question Why? up');
        click('Move question Why? up');
        click('Move question Where? down');
        expect([texts(), kinds()]).toEqual([['Why?', 'Days?', 'Where?'], ['text', 'many', 'one']]);
        expect([options(1), options(2), options(3)]).toEqual([[], ['Mon', 'Tue'], ['Park', 'Cafe']]);
        await publish();
        expect(sent()[0].questions).toEqual([
            {text: 'Why?', kind: 'text'},
            {text: 'Days?', kind: 'many', options: [{label: 'Mon'}, {label: 'Tue'}]},
            {text: 'Where?', kind: 'one', options: [{label: 'Park'}, {label: 'Cafe'}]},
        ]);
    });

    test('the first cannot go up nor the last down, and a single one cannot move', () => {
        show();
        expect([button('Move question 1 up').disabled, button('Move question 1 down').disabled]).toEqual([true, true]);
        click('Add question');
        click('Add question');
        const ends = [1, 2, 3].map((n) => [button(`Move question ${n} up`).disabled, button(`Move question ${n} down`).disabled]);
        expect(ends).toEqual([[true, false], [false, false], [false, true]]);
    });

    test('removing takes out only that question or option', () => {
        three();
        click('Remove question Days?');
        expect([texts(), kinds(), options(1)]).toEqual([['Where?', 'Why?'], ['one', 'text'], ['Park', 'Cafe']]);
        click('Add option to question Where?');
        type('Question 1 option 3', 'Pub');
        click('Remove option Cafe from question Where?');
        expect(options(1)).toEqual(['Park', 'Pub']);
    });
});

describe('every control has its own name', () => {
    const expectUnique = () => {
        const names = [...screen.getAllByRole('button'), ...screen.getAllByRole('textbox'), ...screen.getAllByRole('combobox')].
            map((el) => el.getAttribute('aria-label') ?? (el.textContent!.trim() || (el as HTMLInputElement).labels![0].textContent));
        expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
        expect(names).not.toContain('');
    };

    test.each([
        ['empty', ['', '', '']],
        ['equal, also but for spaces', ['Same', ' Same', 'Same ']],
        ['called like an empty one', ['question 2', '', '']],
        ['called like themselves and each other', ['question 1', 'question 1', 'question 2']],
        ['only a number', ['3', '1', '']],
    ])('questions that are %s', (_name, names) => {
        show();
        click('Add question');
        click('Add question');
        names.forEach((name, i) => type(`Question ${i + 1} text`, name));
        expectUnique();
    });

    test('options that are empty, equal, numbers or called like an empty one', () => {
        show();
        for (let i = 0; i < 5; i++) {
            click('Add option to question 1');
        }
        ['Same', 'Same ', '', ' ', 'option 3', '4', 'Other'].forEach((label, i) => type(`Question 1 option ${i + 1}`, label));
        expectUnique();
    });

    test('a button named after a tricky question acts on that question', () => {
        show();
        click('Add question');
        type('Question 1 text', 'question 2');
        fireEvent.click(button('Remove question 2'));
        expect(texts()).toEqual(['question 2']);
    });

    test('two forms on one page share no element id', () => {
        const {container} = show();
        show();
        const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(container.querySelectorAll('[id]').length).toBeGreaterThan(5);
    });
});

describe('focus', () => {
    test('starts on the title and goes to each added row', () => {
        show();
        expect(document.activeElement).toBe(input('Title'));
        click('Add option to question 1');
        expect(focused()).toBe('Question 1 option 3');
        click('Add question');
        expect(focused()).toBe('Question 2 text');
    });

    test('stays on the pressed arrow, and switches to the other one at an end', () => {
        show();
        click('Add question');
        click('Add question');
        type('Question 1 text', 'A');
        click('Move question A down');
        expect(focused()).toBe('Move question A down');
        click('Move question A down');
        expect(focused()).toBe('Move question A up');
        click('Move question A up');
        expect(focused()).toBe('Move question A up');
        click('Move question A up');
        expect(focused()).toBe('Move question A down');
    });

    test('after a removal goes to the next row, else the one before, else the add button', () => {
        show();
        click('Add question');
        click('Add question');
        ['A', 'B', 'C'].forEach((name, i) => type(`Question ${i + 1} text`, name));
        click('Remove question B');
        expect((document.activeElement as HTMLInputElement).value).toBe('C');
        click('Remove question C');
        expect((document.activeElement as HTMLInputElement).value).toBe('A');
        type('Question 1 option 2', 'Last');
        click('Remove option option 1 from question A');
        expect((document.activeElement as HTMLInputElement).value).toBe('Last');
        click('Remove option Last from question A');
        expect(focused()).toBe('Add option to question A');
        click('Remove question A');
        expect(focused()).toBe('Add question');
    });

    test('typing does not move it', () => {
        show();
        click('Add question');
        input('Question 1 text').focus();
        type('Question 1 text', 'A');
        expect(focused()).toBe('Question 1 text');
    });
});

describe('sending', () => {
    test('two submits in the same tick send one request, and the buttons and Escape are off meanwhile', async () => {
        const reply = deferred<Survey>();
        mocked.createSurvey.mockReturnValue(reply.promise);
        const {onSaved, onClose} = ready();
        const form = screen.getByRole('dialog');
        act(() => {
            form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
            form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
        });
        fireEvent.submit(form);
        expect(mocked.createSurvey).toHaveBeenCalledTimes(1);
        expect([button(PUBLISH).disabled, button('Cancel').disabled]).toEqual([true, true]);
        fireEvent.keyDown(form, {key: 'Escape'});
        click('Cancel');
        expect(onClose).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
        await act(async () => reply.resolve(saved));
        expect(onSaved.mock.calls).toEqual([[saved]]);
        fireEvent.submit(form);
        expect(mocked.createSurvey).toHaveBeenCalledTimes(1);
    });

    test('an error keeps every input, and the next try sends the same and clears the message', async () => {
        mocked.createSurvey.mockRejectedValueOnce(new client.ApiError('the team has too many surveys', 409));
        const {onSaved, onClose} = ready();
        click('Add option to question Where?');
        click('Add question');
        type('Question 2 text', ' Why? ');
        type('Question 2 kind', 'text');
        choose('Anonymous');
        await publish();
        expect(alertText()).toBe('the team has too many surveys');
        expect([input('Title').value, texts(), kinds(), options(1)]).toEqual(['Lunch', ['Where?', ' Why? '], ['one', 'text'], ['Park', 'Cafe', '']]);
        expect([input('Named').checked, input('Anonymous').checked]).toEqual([false, true]);
        expect([onSaved, onClose].map((f) => f.mock.calls.length)).toEqual([0, 0]);

        const retry = deferred<Survey>();
        mocked.createSurvey.mockReturnValue(retry.promise);
        await publish();
        expect(alertText()).toBeUndefined();
        await act(async () => retry.resolve(saved));
        expect(sent()[1]).toEqual(sent()[0]);
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    test.each([
        ['a network failure', new TypeError('Failed to fetch'), 'Failed to fetch'],
        ['no message', new Error(''), 'Something went wrong'],
        ['not an error', 'boom', 'Something went wrong'],
    ])('%s says something and turns the buttons on again', async (_name, err, message) => {
        mocked.createSurvey.mockRejectedValue(err);
        ready();
        await publish();
        expect(alertText()).toBe(message);
        expect([button(PUBLISH).disabled, button('Cancel').disabled]).toEqual([false, false]);
    });
});

test('Escape from inside a row and Cancel close without saving; other keys and the row buttons do not', () => {
    const {onClose} = ready();
    fireEvent.keyDown(input('Question 1 text'), {key: 'a'});
    fireEvent.keyDown(input('Question 1 text'), {key: 'Enter'});
    click('Add option to question Where?');
    click('Add question');
    click('Move question Where? down');
    click('Remove question Where?');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(input('Question 1 option 1'), {key: 'Escape'});
    expect(onClose).toHaveBeenCalledTimes(1);
    click('Cancel');
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(mocked.createSurvey).not.toHaveBeenCalled();
    expect(alertText()).toBeUndefined();
});
