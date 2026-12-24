// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import {useCardLink} from './card_link';
import InboxMain from './inbox_main';
import SurveysMain from './surveys_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {getInbox, inboxItemReceived, resetInbox} from '../inbox_store';
import type {InboxItem, Survey} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
    listSurveys: jest.fn(),
    getSurvey: jest.fn(),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const item = (id: string, over: Partial<InboxItem> = {}): InboxItem => ({id, user_id: 'me', kind: 'survey', team_id: 'u', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'ann', snippet: '', create_at: NOW - 120000, read_at: 0, survey_id: 's1', survey_title: 'Lunch', ...over});
const plain = (over: Partial<InboxItem>) => item('1', {survey_id: undefined, survey_title: undefined, ...over});

let teamId: string;
let teams: Record<string, {name?: string}>;
let push: jest.Mock;
const setHistory = (value: unknown) => {
    (window as unknown as {WebappUtils?: unknown}).WebappUtils = value;
};

const show = async (...items: InboxItem[]) => {
    mocked.listInbox.mockResolvedValue({items, unread_count: items.filter((i) => !i.read_at).length});
    const view = render(<InboxMain/>);
    await act(async () => {});
    return view;
};
const row = () => screen.getByRole('listitem').textContent;
const hrefs = () => screen.queryAllByRole('link').map((a) => a.getAttribute('href'));

beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetInbox();
    teamId = 't';
    teams = {t: {name: 'loft'}, u: {name: 'my annex'}};
    const profiles = {ann: {username: 'ann'}};
    setHostStore({getState: () => ({entities: {teams: {currentTeamId: teamId, teams}, users: {currentUserId: 'me', profiles}}}), subscribe: () => () => {}});
    mocked.markInboxRead.mockResolvedValue(undefined);
    push = jest.fn();
    setHistory({browserHistory: {push}});
    window.history.replaceState(null, '', '/loft/inbox');
});
afterEach(() => {
    cleanup();
    setHostStore(null);
    setHistory(undefined);
    jest.restoreAllMocks();
});

describe('a survey item', () => {
    test('shows label, author, title and time, and not the snippet', async () => {
        await show(item('1', {snippet: 'secret words', activity_kind: 'created'}));
        expect(row()).toBe('Surveyann: Lunch2 minutes ago');
    });

    test.each<[string, Partial<InboxItem>]>([
        ['no title', {survey_title: undefined}],
        ['an empty title', {survey_title: ''}],
        ['a blank title', {survey_title: ' \n '}],
    ])('with %s is a deleted survey without a link', async (_, over) => {
        await show(item('1', over));
        expect(row()).toContain('ann: Deleted survey');
        expect(hrefs()).toEqual([]);
        fireEvent.click(screen.getByText('ann: Deleted survey'));
        expect(mocked.markInboxRead).not.toHaveBeenCalled();
        expect(push).not.toHaveBeenCalled();
    });

    test('without a survey id has its title and no link', async () => {
        await show(item('1', {survey_id: ''}));
        expect(row()).toContain('ann: Lunch');
        expect(hrefs()).toEqual([]);
    });

    test('a title is trimmed and shown as text', async () => {
        await show(item('1', {survey_title: '  <b>@all</b> '}));
        expect(row()).toContain('ann: <b>@all</b>2 minutes');
    });

    test('links by its own team, else by the current one, with everything escaped', async () => {
        await show(item('1', {survey_id: 'a&b'}), item('2', {team_id: 'left', survey_id: 's2'}));
        expect(hrefs()).toEqual(['/my%20annex/surveys?survey=a%26b', '/loft/surveys?survey=s2']);
    });

    test('without any known team has no link', async () => {
        teams = {};
        await show(item('1'));
        expect(hrefs()).toEqual([]);
    });

    test('a read one opens without being marked again; an unread one is marked once', async () => {
        await show(item('1', {read_at: 5}), item('2', {survey_id: 's2'}));
        await act(async () => {
            fireEvent.click(screen.getAllByRole('link')[0]);
        });
        expect(mocked.markInboxRead).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent.click(screen.getAllByRole('link')[1]);
        });
        expect(mocked.markInboxRead.mock.calls).toEqual([[['2']]]);
        expect(push.mock.calls).toEqual([['/my%20annex/surveys?survey=s1'], ['/my%20annex/surveys?survey=s2']]);
        expect(getInbox().unreadCount).toBe(0);
    });

    test('a live one appears on top as unread and opens like the others', async () => {
        await show(item('1', {read_at: 5}));
        act(() => inboxItemReceived(item('2', {create_at: NOW, survey_id: 's2', survey_title: 'Dinner'})));
        expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Surveyann: Dinnernow', 'Surveyann: Lunch2 minutes ago']);
        expect(screen.getAllByTestId('unread-dot')).toHaveLength(1);
        expect(hrefs()[0]).toBe('/my%20annex/surveys?survey=s2');
    });
});

// The host changes the team first and then shows the product, so the screen starts in the item's own team.
describe('from an inbox item of another team to the Surveys screen', () => {
    const lunch: Survey = {id: 's1', team_id: 'u', title: 'Lunch', questions: [], anonymous: true, created_by: 'ann', create_at: 1, closed_at: 5, answer_count: 0, answered: false};
    const follow = async () => {
        push.mockImplementation((href: string) => window.history.pushState(null, '', href));
        const inbox = await show(item('1'));
        await act(async () => {
            fireEvent.click(screen.getByRole('link'));
        });
        inbox.unmount();
        teamId = 'u';
        render(<SurveysMain/>);
        await act(async () => {});
    };

    beforeEach(() => {
        mocked.listSurveys.mockResolvedValue([]);
        mocked.listTeamUsers.mockResolvedValue([]);
        mocked.listDepartments.mockResolvedValue([]);
        mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
    });

    test('the survey is open', async () => {
        mocked.getSurvey.mockResolvedValue(lunch);
        await follow();
        expect(mocked.listSurveys.mock.calls).toEqual([['u']]);
        screen.getByRole('heading', {name: 'Lunch'});
        screen.getByText('This survey is closed.');
    });

    test('an old row of a deleted survey leads to the message above the list', async () => {
        mocked.getSurvey.mockRejectedValue(new client.ApiError('not found', 404));
        await follow();
        expect(screen.getByRole('alert').textContent).toBe('This survey no longer exists.');
        screen.getByText('No surveys yet. Create the first one.');
    });
});

describe('other kinds', () => {
    // Every one also carries survey fields, which only a survey item may use.
    test.each<[InboxItem['kind'], Partial<InboxItem>, string, string]>([
        ['mention', {snippet: 'hi', post_id: 'p1'}, 'Mentionann: hi', '/my%20annex/pl/p1'],
        ['reply', {snippet: 'yes', post_id: 'p2'}, 'Replyann: yes', '/my%20annex/pl/p2'],
        ['issue', {issue_key: 'AB-1', issue_title: 'Leak'}, 'Issueann: AB-1 Leak', '/my%20annex/tracker?issue=AB-1'],
        ['doc', {doc_id: 'd1', doc_title: 'Plan', snippet: 'see'}, 'Documentann: Plan — see', '/my%20annex/docs?doc=d1'],
        ['event', {event_id: 'e1', event_title: 'Party', activity_kind: 'invited'}, 'Eventann: Party (invited you)', '/my%20annex/calendar?event=e1'],
        ['card', {card_id: 'c1', card_title: 'Lease', snippet: 'due'}, 'Cardann: Lease — due', '/my%20annex/cards?card=c1'],
    ])('%s is unchanged', async (kind, over, text, href) => {
        await show(item('1', {kind, ...over}));
        expect(row()).toBe(`${text}2 minutes ago`);
        expect(hrefs()).toEqual([href]);
    });

    test('an unknown future kind shows its snippet, links to its post if it has one, and breaks nothing', async () => {
        const kind = 'recording' as InboxItem['kind'];
        await show(plain({kind, snippet: 'new thing', post_id: 'p9'}), item('2', {kind, snippet: 'no post'}), item('3'));
        expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['ann: new thing2 minutes ago', 'ann: no post2 minutes ago', 'Surveyann: Lunch2 minutes ago']);
        expect(hrefs()).toEqual(['/my%20annex/pl/p9', '/my%20annex/surveys?survey=s1']);
    });
});

describe('the card and survey parameters of one address', () => {
    type Link = ReturnType<typeof useCardLink>;
    let card: Link;
    let survey: Link;
    const Both = ({team}: {team: string}) => {
        card = useCardLink(team);
        survey = useCardLink(team, 'survey');
        return <p>{`${card.cardId}|${survey.cardId}`}</p>;
    };
    const shown = () => screen.getByRole('paragraph').textContent;
    const search = () => window.location.search;

    beforeEach(() => setHistory(undefined));

    test('opening and closing one leaves the other, other parameters and the hash alone', () => {
        window.history.replaceState(null, '', '/loft/surveys?a=1&card=c1&survey=s1&b=2#x');
        render(<Both team='t'/>);
        expect(shown()).toBe('c1|s1');
        act(() => survey.openCard('s2'));
        expect([shown(), search()]).toEqual(['c1|s2', '?a=1&card=c1&survey=s2&b=2']);
        act(() => card.closeCard('c1'));
        expect([shown(), search()]).toEqual(['|s2', '?a=1&survey=s2&b=2']);
        act(() => card.openCard('c3'));
        act(() => survey.closeCard('s2'));
        expect([shown(), search(), window.location.hash]).toEqual(['c3|', '?a=1&b=2&card=c3', '#x']);
    });

    test('closing with the id of the other parameter does nothing', () => {
        window.history.replaceState(null, '', '/loft/surveys?card=same&survey=s1');
        render(<Both team='t'/>);
        act(() => survey.closeCard('same'));
        act(() => card.closeCard('s1'));
        expect([shown(), search()]).toEqual(['same|s1', '?card=same&survey=s1']);
    });

    test('a team switch drops only the parameter of the screen that is shown', () => {
        const One = ({team}: {team: string}) => {
            survey = useCardLink(team, 'survey');
            return <p>{survey.cardId}</p>;
        };
        window.history.replaceState(null, '', '/loft/surveys?card=c1&survey=s1&a=1');
        const {rerender} = render(<One team='t'/>);
        rerender(<One team='u'/>);
        expect([shown(), search()]).toEqual(['', '?card=c1&a=1']);
    });
});
