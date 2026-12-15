// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, render, screen} from '@testing-library/react';
import React from 'react';

import Backlinks from './backlinks';
import DocsMain from './docs_main';
import InboxMain from './inbox_main';
import Loading from './loading';
import PlannerMain from './planner_main';
import {setHostStore} from './tracker_main';

import {resetCalendar} from '../calendar_store';
import * as client from '../client';
import {resetDocs} from '../docs_store';
import {resetInbox} from '../inbox_store';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getBacklinks: jest.fn(),
    listTeamDocs: jest.fn(),
    listInbox: jest.fn(),
    listAssignedIssues: jest.fn(),
    getProject: jest.fn(),
    listCalendars: jest.fn(),
    listEvents: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

type Win = {Components?: unknown};
const win = window as unknown as Win;
const hadComponents = 'Components' in win;
const originalComponents = win.Components;

type PigeonProps = {size?: number};
const pigeonProps: PigeonProps[] = [];
const FakePigeon = (props: PigeonProps) => {
    pigeonProps.push(props);
    return (
        <div
            role='status'
            aria-label='Loading Icon'
            data-testid='fake-pigeon'
            data-size={String(props.size)}
        />
    );
};
const installPigeon = () => {
    win.Components = {PigeonLoader: FakePigeon};
};
const lastSize = () => pigeonProps[pigeonProps.length - 1]?.size;

// Never settles: keeps each pane in its loading state for the whole test.
const pending = <T, >() => new Promise<T>(() => {});

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
});

// Exactly one exposed status named "Loading…", with the host's own status inside an aria-hidden wrapper.
const expectSinglePigeonStatus = (size: number) => {
    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(1);
    expect(statuses[0].getAttribute('aria-label')).toBe('Loading…');
    expect(screen.getByRole('status', {name: 'Loading…'})).toBe(statuses[0]);
    expect(screen.queryByRole('status', {name: 'Loading Icon'})).toBeNull();
    const inner = screen.getByTestId('fake-pigeon');
    expect(statuses[0].contains(inner)).toBe(true);
    expect(inner.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(inner.getAttribute('data-size')).toBe(String(size));
    expect(screen.queryByText('Loading…')).toBeNull();
};

beforeEach(() => {
    jest.resetAllMocks();
    pigeonProps.length = 0;
    delete win.Components;
});
afterEach(() => {
    if (hadComponents) {
        win.Components = originalComponents;
    } else {
        delete win.Components;
    }
});

describe('Loading: fallback text when the host has no PigeonLoader', () => {
    test.each<[string, () => void]>([
        ['window.Components undefined', () => {
            delete win.Components;
        }],
        ['window.Components an empty object', () => {
            win.Components = {};
        }],
        ['PigeonLoader null', () => {
            win.Components = {PigeonLoader: null};
        }],
        ['PigeonLoader undefined', () => {
            win.Components = {PigeonLoader: undefined};
        }],
        ['window.Components null', () => {
            win.Components = null;
        }],
    ])('%s renders the plain text, no status, no crash', (_label, setup) => {
        setup();
        const {container} = render(<Loading style={{color: 'red'}}/>);
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryAllByRole('status', {hidden: true})).toHaveLength(0);
        const el = container.firstElementChild as HTMLElement;
        expect(el.textContent).toBe('Loading…');
        expect(el.style.color).toBe('red');
    });

    test('no props at all still renders the text', () => {
        render(<Loading/>);
        expect(screen.getByText('Loading…')).toBeTruthy();
    });
});

describe('Loading: host pigeon branch', () => {
    beforeEach(installPigeon);

    test('defaults to size 48', () => {
        render(<Loading/>);
        expect(lastSize()).toBe(48);
        expectSinglePigeonStatus(48);
    });

    test.each([24, 48, 1, 0])('passes size %i through to the host loader', (size) => {
        render(<Loading size={size}/>);
        expect(lastSize()).toBe(size);
        expectSinglePigeonStatus(size);
    });

    test('passes only size to the host loader (no style, no className leak)', () => {
        render(
            <Loading
                size={24}
                style={{color: 'red'}}
            />,
        );
        expect(Object.keys(pigeonProps[0]).sort()).toEqual(['size']);
    });

    test('the inner host status is hidden from the accessibility tree but present in the DOM', () => {
        render(<Loading/>);
        const all = screen.getAllByRole('status', {hidden: true});
        expect(all).toHaveLength(2);
        expect(screen.getByRole('status', {name: 'Loading Icon', hidden: true}).closest('[aria-hidden="true"]')).not.toBeNull();
    });

    test('style lands on the outer status element, not on the inner wrapper', () => {
        render(<Loading style={{color: 'red', padding: '3px'}}/>);
        const outer = screen.getByRole('status', {name: 'Loading…'});
        expect(outer.style.color).toBe('red');
        expect(outer.style.padding).toBe('3px');
        const wrapper = screen.getByTestId('fake-pigeon').parentElement as HTMLElement;
        expect(wrapper.getAttribute('aria-hidden')).toBe('true');
        expect(wrapper.getAttribute('style')).toBeNull();
    });

    test('without style the outer element carries no inline style', () => {
        render(<Loading/>);
        expect(screen.getByRole('status', {name: 'Loading…'}).getAttribute('style')).toBeNull();
    });
});

describe('Loading: host global changes after mount (read at render)', () => {
    test('PigeonLoader added after first render shows up on the next render, not before', () => {
        const {rerender} = render(<Loading size={24}/>);
        expect(screen.getByText('Loading…')).toBeTruthy();
        installPigeon();

        // Nothing re-reads the global until React renders the component again.
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryByRole('status')).toBeNull();

        rerender(<Loading size={24}/>);
        expect(lastSize()).toBe(24);
        expectSinglePigeonStatus(24);
    });

    test('PigeonLoader removed after mount falls back to text on the next render', () => {
        installPigeon();
        const {rerender} = render(<Loading/>);
        expectSinglePigeonStatus(48);
        delete win.Components;
        rerender(<Loading/>);
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryAllByRole('status', {hidden: true})).toHaveLength(0);
    });
});

describe('callers show the pigeon at the right size while loading', () => {
    const host = {
        entities: {
            teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}},
            users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone: 'UTC'}}}},
        },
    };

    beforeEach(() => {
        installPigeon();
        resetDocs();
        resetInbox();
        resetCalendar();
        localStorage.clear();
        window.history.pushState({}, '', '/loft/docs');
        setHostStore({getState: () => host, subscribe: () => () => {}});
    });
    afterEach(() => {
        setHostStore(null);
        window.history.pushState({}, '', '/');
    });

    test('backlinks (inline) uses size 24', async () => {
        mocked.getBacklinks.mockReturnValue(pending());
        render(
            <Backlinks
                issueId='i1'
                currentTeamId='t'
                teams={{t: {name: 'loft'}}}
            />,
        );
        await flush();
        expect(mocked.getBacklinks).toHaveBeenCalled();
        expect(lastSize()).toBe(24);
        expectSinglePigeonStatus(24);
        expect(screen.getByRole('status', {name: 'Loading…'}).getAttribute('style')).not.toBeNull();
    });

    test('docs main pane uses size 48', async () => {
        mocked.listTeamDocs.mockReturnValue(pending());
        render(<DocsMain/>);
        await flush();
        expect(mocked.listTeamDocs).toHaveBeenCalledWith('t');
        expect(lastSize()).toBe(48);
        expectSinglePigeonStatus(48);
    });

    test('inbox main pane uses size 48', async () => {
        mocked.listInbox.mockReturnValue(pending());
        render(<InboxMain/>);
        await flush();
        expect(mocked.listInbox).toHaveBeenCalledWith(0);
        expect(lastSize()).toBe(48);
        expectSinglePigeonStatus(48);
    });

    test('planner main pane (backlog) uses size 48', async () => {
        mocked.listAssignedIssues.mockReturnValue(pending());
        mocked.listCalendars.mockReturnValue(pending());
        mocked.listEvents.mockReturnValue(pending());
        render(<PlannerMain now={Date.UTC(2027, 1, 10, 10, 7)}/>);
        await flush();
        expect(mocked.listAssignedIssues).toHaveBeenCalled();
        expect(lastSize()).toBe(48);
        expectSinglePigeonStatus(48);
    });
});
