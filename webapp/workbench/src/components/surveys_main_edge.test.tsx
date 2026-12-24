// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import SurveysMain from './surveys_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {loadPeople} from '../people_store';
import type {Survey, SurveyListItem, SurveyResults, TeamUser} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listSurveys: jest.fn(),
    getSurvey: jest.fn(),
    getSurveyResults: jest.fn(),
    answerSurvey: jest.fn(),
    createSurvey: jest.fn(),
    closeSurvey: jest.fn(),
    deleteSurvey: jest.fn(),
    listMyChannels: jest.fn(),
    createPost: jest.fn(),
}));
const mockPeople = {
    state: {teamId: '', users: [] as TeamUser[], canAdmin: false},
    listeners: new Set<() => void>(),
};
jest.mock('../people_store', () => {
    const {useSyncExternalStore} = jest.requireActual('react');
    return {
        usePeople: () => useSyncExternalStore((l: () => void) => {
            mockPeople.listeners.add(l);
            return () => mockPeople.listeners.delete(l);
        }, () => mockPeople.state),
        loadPeople: jest.fn(),
        displayName: jest.requireActual('../people_store').displayName,
    };
});
const mocked = client as jest.Mocked<typeof client>;
const mockedLoadPeople = loadPeople as jest.MockedFunction<typeof loadPeople>;
const {ApiError} = client;

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const person = (id: string, over: Partial<TeamUser> = {}): TeamUser => ({id, username: id, first_name: '', last_name: '', nickname: '', position: '', ...over});
const ann = person('ann');
const setPeople = (over: Partial<typeof mockPeople.state>) => act(async () => {
    mockPeople.state = {...mockPeople.state, ...over};
    mockPeople.listeners.forEach((l) => l());
});

const survey = (id: string, over: Partial<Survey> = {}): Survey => ({
    id,
    team_id: 't',
    title: `Survey ${id}`,
    questions: [{id: `q-${id}`, text: `Why ${id}?`, kind: 'text', options: []}],
    anonymous: false,
    created_by: 'ann',
    create_at: 1,
    closed_at: 0,
    answer_count: 0,
    answered: false,
    ...over,
});
const results = (label: string): SurveyResults => ({answer_count: 1, hidden: '', questions: [{id: 'q', text: label, kind: 'text', options: [], texts: []}]});

// What the fake server holds; a test changes it before the action under test.
let db: Survey[];
const listOf = (team: string): SurveyListItem[] => db.filter((s) => s.team_id === team).map((s) => ({...s, questions: undefined}));
const change = (id: string, over: Partial<Survey>) => {
    db = db.map((s) => (s.id === id ? {...s, ...over} : s));
};

const TEAMS = {t: {name: 'loft'}, u: {name: 'annex'}};
let teamId = 't';
let me = 'bob';
const hostListeners = new Set<() => void>();
const switchTeam = (id: string) => act(async () => {
    teamId = id;
    hostListeners.forEach((l) => l());
});

const go = (url: string) => act(async () => {
    window.history.pushState({}, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
});
const mount = async (search = '') => {
    window.history.replaceState({}, '', `/loft/surveys${search}`);
    const view = render(<SurveysMain/>);
    await act(async () => {});
    return view;
};
const settle = (fn: () => void) => act(async () => fn());

const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const has = (name: string) => screen.queryByRole('button', {name}) !== null;
const click = (name: string) => act(async () => {
    fireEvent.click(button(name));
});
const alerts = () => screen.queryAllByRole('alert').map((a) => a.textContent);
const loading = () => screen.queryByText('Loading…') !== null;
const rows = () => {
    const list = screen.queryByRole('list', {name: 'Surveys'});
    return list ? within(list).queryAllByRole('listitem').map((li) => li.textContent) : null;
};
const titles = () => {
    const list = screen.queryByRole('list', {name: 'Surveys'});
    return list ? within(list).queryAllByRole('button').map((b) => b.textContent) : null;
};
const openTitle = () => screen.queryAllByRole('heading', {level: 3})[0]?.textContent ?? null;
const box = (id: string) => screen.getByLabelText(`Why ${id}?`) as HTMLTextAreaElement;
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const dialog = () => screen.queryByRole('dialog');
const search = () => window.location.search;

const EMPTY = 'No surveys yet. Create the first one.';
const GONE = 'This survey no longer exists.';
const FORBIDDEN = 'You cannot open this survey.';
const PUBLISHED = 'Survey published. The team is being notified.';

const fillForm = async (title = 'New one') => {
    await click('New survey');
    type('Title', title);
    type('Question 1 text', 'Why?');
    type('Question 1 kind', 'text');
    fireEvent.click(screen.getByLabelText('Named'));
};
const publish = () => click('Publish and notify team');

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    teamId = 't';
    me = 'bob';
    hostListeners.clear();
    mockPeople.listeners.clear();
    mockPeople.state = {teamId: 't', users: [ann, person('bob')], canAdmin: false};
    mockedLoadPeople.mockResolvedValue(undefined);
    db = [survey('s1'), survey('s2'), survey('x1', {team_id: 'u'})];
    mocked.listSurveys.mockImplementation(async (team) => listOf(team));
    mocked.getSurvey.mockImplementation(async (id) => {
        const found = db.find((s) => s.id === id);
        if (!found) {
            throw new ApiError('survey not found', 404);
        }
        return {...found};
    });
    mocked.getSurveyResults.mockImplementation(async (id) => results(`Results of ${id}`));
    mocked.closeSurvey.mockImplementation(async (id) => {
        change(id, {closed_at: 9});
        return db.find((s) => s.id === id)!;
    });
    mocked.deleteSurvey.mockImplementation(async (id) => {
        db = db.filter((s) => s.id !== id);
    });
    mocked.createSurvey.mockImplementation(async (team, input) => {
        const saved = survey('new', {team_id: team, title: input.title, created_by: me});
        db = [saved, ...db];
        return saved;
    });
    mocked.listMyChannels.mockResolvedValue([]);
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: teamId, teams: TEAMS}, users: {currentUserId: me}}}),
        subscribe: (l) => {
            hostListeners.add(l);
            return () => hostListeners.delete(l);
        },
    });
});
afterEach(() => {
    cleanup();
    setHostStore(null);
    const errors = consoleError.mock.calls;
    consoleError.mockRestore();
    expect(errors).toEqual([]);
});

describe('list', () => {
    test('is loading until the reply, then says that there are none', async () => {
        const reply = deferred<SurveyListItem[]>();
        mocked.listSurveys.mockReturnValue(reply.promise);
        await mount();
        expect([loading(), rows(), screen.queryByText(EMPTY)]).toEqual([true, null, null]);
        await settle(() => reply.resolve([]));
        expect(loading()).toBe(false);
        screen.getByText(EMPTY);
        expect(button('New survey').disabled).toBe(false);
        expect(mockedLoadPeople.mock.calls).toEqual([['t']]);
    });

    test.each<[Partial<Survey>, string]>([
        [{}, 'ann · Open · Named · 0 answers'],
        [{answer_count: 1}, 'ann · Open · Named · 1 answer'],
        [{answer_count: 2, answered: true}, 'ann · Open · Named · 2 answers · Answered'],
        [{anonymous: true, closed_at: 5}, 'ann · Closed · Anonymous · 0 answers'],
        [{anonymous: true, closed_at: 5, answer_count: 21, answered: true}, 'ann · Closed · Anonymous · 21 answers · Answered'],
        [{created_by: 'gone'}, 'Former member · Open · Named · 0 answers'],
    ])('a row with %j reads "%s"', async (over, label) => {
        db = [survey('s1', over)];
        await mount();
        expect(rows()).toEqual([`Survey s1${label}`]);
    });

    test('keeps the order of the server and shows a script-like title as text', async () => {
        db = [survey('b', {title: '<b>Z</b>'}), survey('a', {title: 'A'}), survey('c', {title: 'M'})];
        await mount();
        expect(titles()).toEqual(['<b>Z</b>', 'A', 'M']);
    });

    test('names people as elsewhere: full name, else nickname, else username', async () => {
        db = ['full', 'nick', 'user'].map((id) => survey(id, {created_by: id}));
        await setPeople({users: [person('full', {first_name: 'Eva', last_name: 'Lund', nickname: 'E'}), person('nick', {nickname: 'Nicky'}), person('user')]});
        await mount();
        expect(rows()!.map((r) => r!.split(' · ')[0])).toEqual(['Survey fullEva Lund', 'Survey nickNicky', 'Survey useruser']);
    });

    test('while people are not loaded nobody is called a former member', async () => {
        await setPeople({users: []});
        mockedLoadPeople.mockRejectedValue(new Error('people are down'));
        await mount('?survey=s1');
        screen.getByText('Someone will see your name next to your answers.');
        await click('All surveys');
        expect(rows()![0]).toBe('Survey s1Someone · Open · Named · 0 answers');
        expect(alerts()).toEqual([]);
        await setPeople({users: [ann]});
        expect(rows()![0]).toBe('Survey s1ann · Open · Named · 0 answers');
    });

    test.each<[unknown, string]>([
        [new ApiError('The server is busy.', 500), 'The server is busy.'],
        [new Error(''), 'Something went wrong'],
        ['odd', 'Something went wrong'],
    ])('a failed first load shows why, and neither loading nor "none yet" (%#)', async (err, message) => {
        mocked.listSurveys.mockRejectedValue(err);
        await mount();
        expect(alerts()).toEqual([message]);
        expect([loading(), rows(), screen.queryByText(EMPTY)]).toEqual([false, null, null]);
    });

    test('a failed refetch keeps the rows, and the next good one clears the message', async () => {
        await mount('?survey=s1');
        mocked.listSurveys.mockRejectedValueOnce(new ApiError('busy', 500));
        await click('All surveys');
        expect(titles()).toEqual(['Survey s1', 'Survey s2']);
        expect(alerts()).toEqual(['busy']);
        await click('Survey s1');
        db = [survey('s9')];
        await click('All surveys');
        expect(titles()).toEqual(['Survey s9']);
        expect(alerts()).toEqual([]);
    });

    test('without a team nothing is asked for and New survey is off', async () => {
        teamId = '';
        await mount('?survey=s1');
        expect(button('New survey').disabled).toBe(true);
        expect(mocked.listSurveys).not.toHaveBeenCalled();
        expect(mocked.getSurvey).not.toHaveBeenCalled();
        expect(mockedLoadPeople).not.toHaveBeenCalled();
        await switchTeam('t');
        expect(openTitle()).toBe('Survey s1');
    });
});

describe('opening a survey', () => {
    const NOTE = {
        named: 'ann will see your name next to your answers.',
        anonymous: 'Anonymous: nobody sees who wrote what.',
        answered: 'You have answered this survey.',
        closed: 'This survey is closed.',
    };

    test.each<[string, Partial<Survey>, keyof typeof NOTE]>([
        ['open, named', {}, 'named'],
        ['open, anonymous', {anonymous: true}, 'anonymous'],
        ['open, answered', {answered: true}, 'answered'],
        ['closed', {closed_at: 5}, 'closed'],
        ['closed and answered', {closed_at: 5, answered: true}, 'closed'],
    ])('%s: the exact line, the form only when it can be answered, and no buttons of the author', async (_, over, shown) => {
        change('s1', over);
        await mount('?survey=s1');
        expect(Object.values(NOTE).filter((text) => screen.queryByText(text))).toEqual([NOTE[shown]]);
        expect(has('Submit answers')).toBe(shown === 'named' || shown === 'anonymous');
        expect(screen.getAllByRole('button').map((b) => b.textContent!.trim()).filter((b) => b !== 'Submit answers')).toEqual(['All surveys', 'New survey']);
        expect(rows()).toBeNull();
        expect(alerts()).toEqual([]);
    });

    test.each<[string, Partial<Survey>, string[]]>([
        ['open', {}, ['Share', 'Close survey', 'Delete survey']],
        ['closed', {closed_at: 5}, ['Delete survey']],
    ])('the author of an %s one also gets the results and %j', async (_, over, expected) => {
        me = 'ann';
        change('s1', over);
        await mount('?survey=s1');
        expect(['Share', 'Close survey', 'Delete survey'].filter(has)).toEqual(expected);
        screen.getByRole('heading', {name: 'Results'});
        screen.getByText('Results of s1');
    });

    test.each<[string, unknown, string]>([
        ['deleted', new ApiError('survey not found', 404), GONE],
        ['not in that team', new ApiError('forbidden', 403), FORBIDDEN],
        ['another failure', new ApiError('The server is busy.', 500), 'The server is busy.'],
        ['a failure without text', new Error(''), 'Something went wrong'],
    ])('%s: the message above the list', async (_, err, message) => {
        mocked.getSurvey.mockRejectedValue(err);
        await mount('?survey=s1');
        expect(alerts()).toEqual([message]);
        const list = screen.getByRole('list', {name: 'Surveys'});
        expect(screen.getByRole('alert').compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(has('All surveys')).toBe(false);
    });

    test('a survey of another team I am also in is not shown here', async () => {
        await mount('?survey=x1');
        expect(alerts()).toEqual([FORBIDDEN]);
        expect(screen.queryByText('Survey x1')).toBeNull();
        expect(titles()).toEqual(['Survey s1', 'Survey s2']);
        expect(mocked.getSurveyResults).not.toHaveBeenCalled();
    });

    test('from the list: replaces it and writes the address, keeping other parameters; All surveys goes back to a fresh list', async () => {
        await mount('?from=mail');
        await click('Survey s2');
        expect([openTitle(), rows(), search()]).toEqual(['Survey s2', null, '?from=mail&survey=s2']);
        db = [survey('s3'), ...db];
        await click('All surveys');
        expect([openTitle(), search()]).toEqual([null, '?from=mail']);
        expect(titles()).toEqual(['Survey s3', 'Survey s1', 'Survey s2']);
    });

    test('a ?card= link does not open a survey', async () => {
        await mount('?card=s1');
        expect(openTitle()).toBeNull();
        expect(mocked.getSurvey).not.toHaveBeenCalled();
        await click('Survey s2');
        await click('All surveys');
        expect(search()).toBe('?card=s1');
    });

    test('back and forward go between the list and surveys, also past a deleted one', async () => {
        await mount();
        await go('/loft/surveys?survey=s1');
        expect(openTitle()).toBe('Survey s1');
        await go('/loft/surveys?survey=gone');
        expect([openTitle(), alerts()]).toEqual([null, [GONE]]);
        await go('/loft/surveys?survey=s2');
        expect([openTitle(), alerts()]).toEqual(['Survey s2', []]);
        await go('/loft/surveys');
        expect([openTitle(), alerts(), titles()]).toEqual([null, [], ['Survey s1', 'Survey s2']]);
    });

    test('a deleted one is taken off the list, and the message goes when another one is opened', async () => {
        await mount();
        db = db.filter((s) => s.id !== 's1');
        await click('Survey s1');
        expect([titles(), alerts()]).toEqual([['Survey s2'], [GONE]]);
        await click('Survey s2');
        expect([openTitle(), alerts()]).toEqual(['Survey s2', []]);
    });

    test('clicking the survey whose link just failed tries again, as often as needed', async () => {
        mocked.getSurvey.mockRejectedValueOnce(new ApiError('busy', 503)).mockRejectedValueOnce(new ApiError('still busy', 503));
        await mount('?survey=s1');
        expect(alerts()).toEqual(['busy']);
        await click('Survey s1');
        expect(alerts()).toEqual(['still busy']);
        await click('Survey s1');
        expect([openTitle(), alerts(), search()]).toEqual(['Survey s1', [], '?survey=s1']);
        expect(mocked.getSurvey).toHaveBeenCalledTimes(3);
    });

    test('a reload keeps the survey on screen while it runs and when it fails', async () => {
        await mount('?survey=s1');
        const reload = deferred<Survey>();
        mocked.getSurvey.mockReturnValueOnce(reload.promise);
        type('Why s1?', 'because');
        await click('Submit answers');
        expect(mocked.answerSurvey.mock.calls).toEqual([['s1', {'q-s1': ['because']}]]);
        expect([openTitle(), rows(), loading()]).toEqual(['Survey s1', null, false]);
        await settle(() => reload.reject(new ApiError('busy', 500)));
        expect([openTitle(), rows(), alerts()]).toEqual(['Survey s1', null, ['busy']]);
    });

    test('a reload that finds it deleted goes back to the list with the message', async () => {
        await mount('?survey=s1');
        db = db.filter((s) => s.id !== 's1');
        type('Why s1?', 'because');
        await click('Submit answers');
        expect([openTitle(), alerts(), titles()]).toEqual([null, [GONE], ['Survey s2']]);
    });

    test('answering shows that it was answered, here and in the list', async () => {
        await mount('?survey=s1');
        mocked.answerSurvey.mockImplementation(async (id) => change(id, {answered: true, answer_count: 1}));
        type('Why s1?', 'because');
        await click('Submit answers');
        screen.getByText('You have answered this survey.');
        expect(has('Submit answers')).toBe(false);
        await click('All surveys');
        expect(rows()![0]).toContain('1 answer · Answered');
    });
});

describe('late replies', () => {
    test('a list of the previous team, good or failed, is dropped', async () => {
        const slow = deferred<SurveyListItem[]>();
        const slower = deferred<SurveyListItem[]>();
        mocked.listSurveys.mockReturnValueOnce(slow.promise);
        await mount();
        await switchTeam('u');
        expect(titles()).toEqual(['Survey x1']);
        await settle(() => slow.resolve([survey('s1')]));
        expect(titles()).toEqual(['Survey x1']);
        mocked.listSurveys.mockReturnValueOnce(slower.promise);
        await switchTeam('t');
        await switchTeam('u');
        await settle(() => slower.reject(new ApiError('busy', 500)));
        expect([titles(), alerts()]).toEqual([['Survey x1'], []]);
    });

    test('the rows and the error of one team are not shown in another', async () => {
        await mount();
        const reply = deferred<SurveyListItem[]>();
        mocked.listSurveys.mockReturnValueOnce(reply.promise);
        await switchTeam('u');
        expect([titles(), alerts(), loading()]).toEqual([null, [], true]);
        await settle(() => reply.reject(new ApiError('busy', 500)));
        expect([titles(), alerts(), loading()]).toEqual([null, ['busy'], false]);
        mocked.listSurveys.mockReturnValueOnce(deferred<SurveyListItem[]>().promise);
        await switchTeam('t');
        expect([titles(), alerts()]).toEqual([['Survey s1', 'Survey s2'], []]);
    });

    test('an older list does not replace a newer one', async () => {
        await mount('?survey=s1');
        const older = deferred<SurveyListItem[]>();
        mocked.listSurveys.mockReturnValueOnce(older.promise);
        await click('All surveys');
        await click('Survey s1');
        db = [survey('s9')];
        await click('All surveys');
        await settle(() => older.resolve([survey('s1'), survey('s2')]));
        expect(titles()).toEqual(['Survey s9']);
    });

    test('a survey opened before another one, good or failed, is dropped', async () => {
        const first = deferred<Survey>();
        const second = deferred<Survey>();
        await mount();
        mocked.getSurvey.mockReturnValueOnce(first.promise);
        await click('Survey s1');
        mocked.getSurvey.mockReturnValueOnce(second.promise);
        await click('Survey s1');
        await click('Survey s2');
        await settle(() => first.resolve(survey('s1')));
        await settle(() => second.reject(new ApiError('gone', 404)));
        expect([openTitle(), alerts(), search()]).toEqual(['Survey s2', [], '?survey=s2']);
    });

    test('a survey opened before going back to the list or to another team is dropped', async () => {
        const reply = deferred<Survey>();
        mocked.getSurvey.mockReturnValue(reply.promise);
        await mount('?survey=s1');
        await switchTeam('u');
        await settle(() => reply.resolve(survey('s1')));
        expect([openTitle(), alerts(), search(), titles()]).toEqual([null, [], '', ['Survey x1']]);
        const failing = deferred<Survey>();
        mocked.getSurvey.mockReturnValue(failing.promise);
        await click('Survey x1');
        await go('/annex/surveys');
        await settle(() => failing.reject(new ApiError('gone', 404)));
        expect([openTitle(), alerts(), titles()]).toEqual([null, [], ['Survey x1']]);
    });

    test('results of the previous survey, good or failed, are dropped', async () => {
        me = 'ann';
        const good = deferred<SurveyResults>();
        const bad = deferred<SurveyResults>();
        mocked.getSurveyResults.mockReturnValueOnce(good.promise);
        await mount('?survey=s1');
        await go('/loft/surveys?survey=s2');
        screen.getByText('Results of s2');
        await settle(() => good.resolve(results('Late results')));
        mocked.getSurveyResults.mockReturnValueOnce(bad.promise);
        await go('/loft/surveys?survey=s1');
        await go('/loft/surveys?survey=s2');
        await settle(() => bad.reject(new ApiError('late', 500)));
        expect(screen.queryByText('Late results')).toBeNull();
        screen.getByText('Results of s2');
        expect(alerts()).toEqual([]);
    });

    test('results asked for before closing do not replace the ones after it', async () => {
        me = 'ann';
        const before = deferred<SurveyResults>();
        mocked.getSurveyResults.mockReturnValueOnce(before.promise);
        await mount('?survey=s1');
        await click('Close survey');
        await click('Confirm close');
        screen.getByText('Results of s1');
        await settle(() => before.resolve(results('Before closing')));
        expect(screen.queryByText('Before closing')).toBeNull();
        screen.getByText('Results of s1');
    });

    test('a close that ends after opening another survey leaves that one open', async () => {
        me = 'ann';
        const reply = deferred<Survey>();
        mocked.closeSurvey.mockReturnValue(reply.promise);
        await mount('?survey=s1');
        await click('Close survey');
        await click('Confirm close');
        await go('/loft/surveys?survey=s2');
        change('s1', {closed_at: 9});
        await settle(() => reply.resolve(survey('s1', {closed_at: 9})));
        expect([openTitle(), search(), has('Close survey')]).toEqual(['Survey s2', '?survey=s2', true]);
        expect(screen.queryByText('This survey is closed.')).toBeNull();
        await click('All surveys');
        expect(rows()![0]).toContain('Closed');
    });

    test('a delete that ends after opening another survey leaves that one and the address alone', async () => {
        me = 'ann';
        const reply = deferred<void>();
        mocked.deleteSurvey.mockReturnValue(reply.promise);
        await mount('?survey=s1');
        await click('Delete survey');
        await click('Confirm delete');
        await go('/loft/surveys?survey=s2');
        await settle(() => {
            db = db.filter((s) => s.id !== 's1');
            reply.resolve(undefined);
        });
        expect([openTitle(), search(), alerts()]).toEqual(['Survey s2', '?survey=s2', []]);
        await click('All surveys');
        expect(titles()).toEqual(['Survey s2']);
    });

    test.each([
        ['close', 'ends'],
        ['close', 'fails'],
        ['delete', 'ends'],
        ['delete', 'fails'],
    ])('a %s that %s in another team changes nothing there', async (what, how) => {
        me = 'ann';
        const reply = deferred<Survey>();
        const call = (what === 'close' ? mocked.closeSurvey : mocked.deleteSurvey) as jest.Mock;
        call.mockReturnValueOnce(reply.promise);
        await mount('?survey=s1');
        await click(`${what === 'close' ? 'Close' : 'Delete'} survey`);
        await click(`Confirm ${what}`);
        await switchTeam('u');
        await click('Survey x1');
        await settle(() => (how === 'ends' ? reply.resolve(survey('s1', {closed_at: 9})) : reply.reject(new ApiError('late', 500))));
        expect([openTitle(), search(), alerts()]).toEqual(['Survey x1', '?survey=x1', []]);
        expect(has('Close survey')).toBe(true);
    });

    test('a publish that ends in another team opens nothing there', async () => {
        const reply = deferred<Survey>();
        mocked.createSurvey.mockReturnValue(reply.promise);
        await mount();
        await fillForm();
        await publish();
        await switchTeam('u');
        expect(dialog()).toBeNull();
        await click('Survey x1');
        await settle(() => reply.resolve(survey('new')));
        expect([dialog(), openTitle(), search()]).toEqual([null, 'Survey x1', '?survey=x1']);
        expect(mocked.listMyChannels).not.toHaveBeenCalled();
    });

    // The host removes the screen on a team switch, so this is the screen's own second line of defence.
    test('leaving the team while publishing and coming back: published once, in the list, and the form is empty', async () => {
        const reply = deferred<Survey>();
        mocked.createSurvey.mockReturnValue(reply.promise);
        await mount();
        await fillForm('Lunch');
        await publish();
        await switchTeam('u');
        db = [survey('new', {title: 'Lunch'}), ...db];
        await settle(() => reply.resolve(survey('new', {title: 'Lunch'})));
        await switchTeam('t');
        expect(titles()).toContain('Lunch');
        expect(mocked.createSurvey).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(PUBLISHED)).toBeNull();
        expect((screen.queryByLabelText('Title') as HTMLInputElement | null)?.value ?? '').toBe('');
    });

    test('coming back while still publishing: an empty form that can be used, until the reply opens the published survey', async () => {
        const reply = deferred<Survey>();
        mocked.createSurvey.mockReturnValueOnce(reply.promise);
        await mount();
        await fillForm('Lunch');
        await publish();
        await switchTeam('u');
        await switchTeam('t');
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('');
        expect(button('Publish and notify team').disabled).toBe(false);
        const saved = survey('new', {title: 'Lunch', created_by: 'bob'});
        db = [saved, ...db];
        await settle(() => reply.resolve(saved));
        expect(screen.queryByLabelText('Title')).toBeNull();
        expect([openTitle(), search()]).toEqual(['Lunch', '?survey=new']);
        screen.getByRole('dialog', {name: PUBLISHED});
        expect(mocked.createSurvey).toHaveBeenCalledTimes(1);
    });

    test('after leaving the screen no reply touches the address or logs an error', async () => {
        me = 'ann';
        const list = deferred<SurveyListItem[]>();
        const one = deferred<Survey>();
        const found = deferred<SurveyResults>();
        mocked.listSurveys.mockReturnValueOnce(list.promise);
        mocked.getSurvey.mockReturnValueOnce(one.promise);
        (await mount('?survey=s1')).unmount();
        mocked.getSurveyResults.mockReturnValueOnce(found.promise);
        (await mount('?survey=s1')).unmount();
        window.history.replaceState({}, '', '/loft/drive?survey=other');
        await settle(() => {
            list.resolve(listOf('t'));
            one.resolve(survey('s1'));
            found.resolve(results('x'));
        });
        expect(window.location.pathname + search()).toBe('/loft/drive?survey=other');
    });

    test.each(['publish', 'close', 'delete'])('a %s that ends after leaving the screen does not touch the address', async (what) => {
        me = 'ann';
        const reply = deferred<Survey>();
        (({publish: mocked.createSurvey, close: mocked.closeSurvey, delete: mocked.deleteSurvey} as Record<string, unknown>)[what] as jest.Mock).mockReturnValue(reply.promise);
        const view = await mount('?survey=s1');
        if (what === 'publish') {
            await fillForm();
            await publish();
        } else {
            await click(`${what === 'close' ? 'Close' : 'Delete'} survey`);
            await click(`Confirm ${what}`);
        }
        view.unmount();
        window.history.replaceState({}, '', '/loft/drive?survey=other');
        await settle(() => reply.resolve(survey('new')));
        expect(window.location.pathname + search()).toBe('/loft/drive?survey=other');
    });
});

describe('rights', () => {
    test('a team admin gets Close and Delete, and nothing that hints at results', async () => {
        await setPeople({canAdmin: true});
        await mount('?survey=s1');
        expect(['Share', 'Close survey', 'Delete survey'].filter(has)).toEqual(['Close survey', 'Delete survey']);
        await click('Close survey');
        await click('Confirm close');
        screen.getByText('This survey is closed.');
        expect(['Share', 'Close survey', 'Delete survey'].filter(has)).toEqual(['Delete survey']);
        expect(document.body.textContent).not.toMatch(/result/i);
        expect(mocked.getSurveyResults).not.toHaveBeenCalled();
    });

    test('admin rights loaded for another team do not count here, and count once this team is loaded', async () => {
        await setPeople({teamId: 'u', canAdmin: true});
        await mount('?survey=s1');
        expect(['Share', 'Close survey', 'Delete survey'].filter(has)).toEqual([]);
        await setPeople({teamId: 't'});
        expect(['Share', 'Close survey', 'Delete survey'].filter(has)).toEqual(['Close survey', 'Delete survey']);
        await setPeople({canAdmin: false});
        expect(['Share', 'Close survey', 'Delete survey'].filter(has)).toEqual([]);
    });

    test('the author needs no people list and no admin rights', async () => {
        me = 'ann';
        await setPeople({teamId: 'u', users: []});
        await mount('?survey=s1');
        expect(['Share', 'Close survey', 'Delete survey'].filter(has)).toEqual(['Share', 'Close survey', 'Delete survey']);
        expect(mocked.getSurveyResults).toHaveBeenCalledWith('s1');
    });

    test('an admin who goes through all surveys asks only for the results of their own', async () => {
        await setPeople({canAdmin: true});
        change('s2', {created_by: 'bob'});
        await mount('?survey=s1');
        await go('/loft/surveys?survey=s2');
        screen.getByText('Results of s2');
        await go('/loft/surveys?survey=s1');
        expect(screen.queryByText('Results of s2')).toBeNull();
        expect(new Set(mocked.getSurveyResults.mock.calls.map(([id]) => id))).toEqual(new Set(['s2']));
    });
});

describe('results', () => {
    beforeEach(() => {
        me = 'ann';
    });

    test('are loading, then a failure says why while the rest of the survey still works', async () => {
        const reply = deferred<SurveyResults>();
        mocked.getSurveyResults.mockReturnValue(reply.promise);
        await mount('?survey=s1');
        expect(loading()).toBe(true);
        await settle(() => reply.reject(new ApiError('no results now', 500)));
        expect([loading(), alerts()]).toEqual([false, ['no results now']]);
        expect(box('s1').disabled).toBe(false);
        expect(button('Close survey').disabled).toBe(false);
    });

    test('a failed refetch keeps the earlier ones on screen, and a good one clears the message', async () => {
        await mount('?survey=s1');
        mocked.getSurveyResults.mockRejectedValueOnce(new ApiError('busy', 500));
        type('Why s1?', 'because');
        await click('Submit answers');
        screen.getByText('Results of s1');
        expect(alerts()).toEqual(['busy']);
        await click('Close survey');
        await click('Confirm close');
        expect(alerts()).toEqual([]);
        screen.getByText('Results of s1');
    });
});

describe('closing and deleting', () => {
    beforeEach(() => {
        me = 'ann';
    });

    test('Keep open and Keep survey send nothing and bring the buttons back', async () => {
        await mount('?survey=s1');
        await click('Close survey');
        expect(has('Close survey')).toBe(false);
        await click('Keep open');
        await click('Delete survey');
        screen.getByText('Delete this survey and its answers?');
        await click('Keep survey');
        expect(['Close survey', 'Delete survey'].filter(has)).toEqual(['Close survey', 'Delete survey']);
        expect(screen.queryByText(/^(Close|Delete) this survey/)).toBeNull();
        expect(mocked.closeSurvey).not.toHaveBeenCalled();
        expect(mocked.deleteSurvey).not.toHaveBeenCalled();
    });

    test('only one question is asked at a time', async () => {
        await mount('?survey=s1');
        await click('Close survey');
        await click('Delete survey');
        expect(['Confirm close', 'Confirm delete'].filter(has)).toEqual(['Confirm delete']);
        await click('Close survey');
        expect(['Confirm close', 'Confirm delete'].filter(has)).toEqual(['Confirm close']);
    });

    test('an open question does not move to the next survey', async () => {
        await mount('?survey=s1');
        await click('Delete survey');
        await go('/loft/surveys?survey=s2');
        expect(has('Confirm delete')).toBe(false);
    });

    test.each(['close', 'delete'])('a double click on Confirm %s sends one request, with all buttons off meanwhile', async (what) => {
        const reply = deferred<Survey>();
        const call = (what === 'close' ? mocked.closeSurvey : mocked.deleteSurvey) as jest.Mock;
        call.mockReturnValue(reply.promise);
        await mount('?survey=s1');
        await click(`${what === 'close' ? 'Close' : 'Delete'} survey`);
        act(() => {
            button(`Confirm ${what}`).click();
            button(`Confirm ${what}`).click();
        });
        expect(call.mock.calls).toEqual([['s1']]);
        expect(['Share', what === 'close' ? 'Keep open' : 'Keep survey', what === 'close' ? 'Delete survey' : 'Close survey', `Confirm ${what}`].map((b) => button(b).disabled)).toEqual([true, true, true, true]);
        await settle(() => reply.reject(new ApiError('busy', 500)));
        expect(button('Share').disabled).toBe(false);
    });

    test('closing fetches the results again and leaves the survey open on screen', async () => {
        await mount('?survey=s1');
        mocked.getSurveyResults.mockResolvedValue(results('Final results'));
        await click('Close survey');
        await click('Confirm close');
        screen.getByText('Final results');
        screen.getByText('This survey is closed.');
        expect([openTitle(), search(), alerts()]).toEqual(['Survey s1', '?survey=s1', []]);
        expect(['Share', 'Close survey', 'Confirm close', 'Delete survey'].filter(has)).toEqual(['Delete survey']);
    });

    test('a closed survey stays closed on screen when the reload after it fails', async () => {
        await mount('?survey=s1');
        mocked.getSurvey.mockRejectedValue(new ApiError('busy', 500));
        await click('Close survey');
        await click('Confirm close');
        screen.getByText('This survey is closed.');
        expect(has('Share')).toBe(false);
    });

    test('a failed close shows why, keeps a typed answer, and works the second time', async () => {
        await mount('?survey=s1');
        type('Why s1?', 'half a sent');
        mocked.closeSurvey.mockRejectedValueOnce(new ApiError('busy', 500));
        await click('Close survey');
        await click('Confirm close');
        expect(alerts()).toEqual(['busy']);
        expect(mocked.getSurvey).toHaveBeenCalledTimes(2);
        expect(box('s1').value).toBe('half a sent');
        await click('Close survey');
        await click('Confirm close');
        expect(alerts()).toEqual([]);
        screen.getByText('This survey is closed.');
    });

    test('a 409 on closing shows why and picks up what changed meanwhile', async () => {
        await mount('?survey=s1');
        change('s1', {closed_at: 7});
        mocked.closeSurvey.mockRejectedValue(new ApiError('already closed', 409));
        await click('Close survey');
        await click('Confirm close');
        expect(alerts()).toEqual(['already closed']);
        screen.getByText('This survey is closed.');
        expect(['Close survey', 'Confirm close'].filter(has)).toEqual([]);
    });

    test.each(['close', 'delete'])('a 404 on %s goes back to the list, which no longer has it', async (what) => {
        await mount('?survey=s1');
        db = db.filter((s) => s.id !== 's1');
        mocked.closeSurvey.mockRejectedValue(new ApiError('survey not found', 404));
        mocked.deleteSurvey.mockRejectedValue(new ApiError('survey not found', 404));
        await click(`${what === 'close' ? 'Close' : 'Delete'} survey`);
        await click(`Confirm ${what}`);
        expect([openTitle(), alerts(), titles()]).toEqual([null, [GONE], ['Survey s2']]);
    });

    test('a failed delete keeps the survey and the address, and asks again before the next try', async () => {
        await mount('?survey=s1');
        mocked.deleteSurvey.mockRejectedValueOnce(new ApiError('busy', 500));
        await click('Delete survey');
        await click('Confirm delete');
        expect([openTitle(), search(), alerts(), has('Confirm delete')]).toEqual(['Survey s1', '?survey=s1', ['busy'], false]);
        await click('Delete survey');
        await click('Confirm delete');
        expect([openTitle(), search(), alerts(), titles()]).toEqual([null, '', [], ['Survey s2']]);
    });

    test('a deleted survey leaves the list at once, even when the list cannot be fetched again', async () => {
        await mount('?survey=s1');
        mocked.listSurveys.mockRejectedValue(new ApiError('busy', 500));
        await click('Delete survey');
        await click('Confirm delete');
        expect([titles(), alerts()]).toEqual([['Survey s2'], ['busy']]);
    });
});

describe('publishing and sharing', () => {
    test('opens the survey with the share dialog; Skip posts nothing and stays on the survey', async () => {
        await mount();
        await fillForm('Lunch');
        await publish();
        within(dialog()!).getByRole('heading', {name: PUBLISHED});
        expect(screen.queryByLabelText('Title')).toBeNull();
        expect([openTitle(), search()]).toEqual(['Lunch', '?survey=new']);
        await click('Skip');
        expect([dialog(), openTitle(), search()]).toEqual([null, 'Lunch', '?survey=new']);
        expect(mocked.createPost).not.toHaveBeenCalled();
        expect(mocked.createSurvey).toHaveBeenCalledTimes(1);
        await click('All surveys');
        expect(titles()![0]).toBe('Lunch');
    });

    test('a failed post keeps survey and dialog, and trying again publishes nothing', async () => {
        mocked.listMyChannels.mockResolvedValue([{id: 'c1', team_id: 't', type: 'O', name: 'town', display_name: 'Town', delete_at: 0}]);
        mocked.createPost.mockRejectedValueOnce(new ApiError('', 500)).mockResolvedValueOnce(undefined);
        await mount();
        await fillForm('Lunch');
        await publish();
        type('Channel', 'c1');
        await click('Send to channel');
        expect([alerts(), openTitle(), dialog() !== null]).toEqual([['Could not post the message. Try again.'], 'Lunch', true]);
        await click('Send to channel');
        expect([dialog(), openTitle()]).toEqual([null, 'Lunch']);
        expect(mocked.createSurvey).toHaveBeenCalledTimes(1);
        expect(mocked.createPost).toHaveBeenCalledTimes(2);
    });

    test('a failed publish keeps the form as typed and opens nothing', async () => {
        await mount();
        await fillForm('Lunch');
        mocked.createSurvey.mockRejectedValueOnce(new ApiError('100 surveys at most', 409));
        await publish();
        expect(alerts()).toEqual(['100 surveys at most']);
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Lunch');
        expect([screen.queryByText(PUBLISHED), search()]).toEqual([null, '']);
    });

    test('Cancel closes the form without publishing and brings the list up to date', async () => {
        await mount();
        await fillForm();
        db = [survey('s9')];
        await click('Cancel');
        expect([dialog(), titles()]).toEqual([null, ['Survey s9']]);
        expect(mocked.createSurvey).not.toHaveBeenCalled();
    });

    test('Share on a published survey opens the same dialog under its own heading, and keeps a typed answer', async () => {
        me = 'ann';
        await mount('?survey=s1');
        type('Why s1?', 'draft');
        await click('Share');
        within(dialog()!).getByRole('heading', {name: 'Share in a channel'});
        expect(screen.queryByText(PUBLISHED)).toBeNull();
        expect(dialog()!.textContent).toContain(`New survey: \`Survey s1\`\n${window.location.origin}/loft/surveys?survey=s1`);
        await click('Skip');
        expect([dialog(), box('s1').value]).toEqual([null, 'draft']);
        expect(mocked.createPost).not.toHaveBeenCalled();
    });

    test('switching teams with the dialog open leaves neither the dialog nor the survey behind', async () => {
        me = 'ann';
        await mount('?survey=s1');
        await click('Share');
        await switchTeam('u');
        expect([dialog(), openTitle(), titles()]).toEqual([null, null, ['Survey x1']]);
    });

    test('going back or forward with the dialog open leaves no trace of the survey that was open', async () => {
        me = 'ann';
        await mount('?survey=s1');
        await click('Share');
        await go('/loft/surveys?survey=s2');
        expect(screen.queryAllByRole('heading', {name: /^Survey s/}).map((h) => h.textContent)).toEqual(['Survey s2']);
    });

    test('a new survey that is already deleted again leaves only the message and the list', async () => {
        await mount();
        await fillForm('Lunch');
        mocked.getSurvey.mockRejectedValue(new ApiError('survey not found', 404));
        await publish();
        expect([openTitle(), titles()]).toEqual([null, ['Lunch', 'Survey s1', 'Survey s2']]);
        expect(alerts()).toEqual([GONE]);
    });
});
