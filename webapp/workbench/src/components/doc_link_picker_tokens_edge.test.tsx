// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.5: the link picker popup uses panelBg, text, border and shadowPopup.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import DocLinkPicker from './doc_link_picker';

import * as client from '../client';
import {dispatch, resetState} from '../store';
import {sp} from '../style_tokens';
import type {DocMeta, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    searchIssues: jest.fn(),
    listProjects: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const doc = (id: string, title: string): DocMeta => ({id, teamspace_id: 'ts', team_id: 't', parent_id: '', title, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1});

beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    resetState();
    dispatch({type: 'projectsLoaded', projects: [project]});
    mocked.searchIssues.mockResolvedValue([]);
    mocked.listProjects.mockResolvedValue([project]);
});
afterEach(() => jest.useRealTimers());

const setup = () => render(
    <DocLinkPicker
        teamId='t'
        teamName='loft'
        docs={[doc('d1', 'Roadmap')]}
        onPick={jest.fn()}
        onClose={jest.fn()}
    />,
);

const type = (value: string) => fireEvent.change(screen.getByRole('textbox', {name: 'Search docs and issues, or paste a URL'}), {target: {value}});

describe('popup box', () => {
    test('background panelBg, text colour, 1px sp.border, shadowPopup, radius4, padding space8', () => {
        setup();
        const box = screen.getByRole('dialog', {name: 'Insert link'});
        expect(box.style.background).toBe(sp.panelBg);
        expect(box.style.color).toBe(sp.text);
        expect(box.style.border).toBe(`1px solid ${sp.border}`);
        expect(box.style.boxShadow).toBe(sp.shadowPopup);
        expect(box.style.borderRadius).toBe(sp.radius4);
        expect(box.style.padding).toBe(sp.space8);
    });

    test('shadowPopup is the popup token, not the modal one', () => {
        expect(sp.shadowPopup).toBe('var(--sp-shadow-popup)');
        expect(sp.shadowPopup).not.toBe(sp.shadowModal);
    });
});

describe('inner parts', () => {
    test('search input: 1px sp.border, radius4, padding 0 space8, inherits colour', () => {
        setup();
        const input = screen.getByRole('textbox', {name: 'Search docs and issues, or paste a URL'});
        expect(input.style.border).toBe(`1px solid ${sp.border}`);
        expect(input.style.borderRadius).toBe(sp.radius4);
        expect(input.style.padding).toBe(`0 ${sp.space8}`);
        expect(input.style.color).toBe('inherit');
    });

    test('empty query shows no heading, no item and no muted line', () => {
        setup();
        expect(screen.queryByText('No matches')).toBeNull();
        expect(screen.queryAllByRole('group')).toHaveLength(0);
    });

    test('a doc match: heading fontSize11 with space8/space2 margin; item padding space4 space8 and radius4', () => {
        setup();
        type('road');
        const heading = screen.getByText('Docs');
        expect(heading.style.fontSize).toBe(sp.fontSize11);
        expect(heading.style.margin).toBe(`${sp.space8} 0 ${sp.space2}`);
        const b = screen.getByRole('button', {name: 'Roadmap'});
        expect(b.style.padding).toBe(`${sp.space4} ${sp.space8}`);
        expect(b.style.borderRadius).toBe(sp.radius4);
        expect(b.style.color).toBe('inherit');
    });

    test('no match: muted line uses fontSize12 and padding space4 space8', () => {
        setup();
        type('zzz-nothing');
        const muted = screen.getByText('No matches');
        expect(muted.style.fontSize).toBe(sp.fontSize12);
        expect(muted.style.padding).toBe(`${sp.space4} ${sp.space8}`);
        expect(muted.style.opacity).toBe('0.7');
    });
});
