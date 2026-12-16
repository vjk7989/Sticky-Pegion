// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.7.8: the workbench dialogs spread the shared control styles; titles are 20px/600.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import {control} from './controls';
import CreateProjectModal from './create_project_modal';
import EventDialog from './event_dialog';
import MetaManager from './meta_manager';
import {MetaSelect} from './meta_pickers';

import {dispatch, resetState} from '../store';
import {sp} from '../style_tokens';
import type {Calendar, Label, Milestone, Project} from '../types';

const FILES = ['event_dialog.tsx', 'meta_manager.tsx', 'create_project_modal.tsx', 'meta_pickers.tsx'];

describe('source scan', () => {
    for (const f of FILES) {
        const lines = fs.readFileSync(path.resolve(__dirname, f), 'utf8').split('\n');

        test(`${f}: every button, select and input has a style prop`, () => {
            const bare: string[] = [];
            lines.forEach((l, i) => {
                if (!(/^\s*<(button|select|input)\b/).test(l)) {
                    return;
                }
                let j = i;
                let block = l;
                while (!(/\/?>\s*$/).test(lines[j]) && j + 1 < lines.length) {
                    j++;
                    block += '\n' + lines[j];
                }
                if (!block.includes('style=')) {
                    bare.push(`${f}:${i + 1}`);
                }
            });
            expect(bare).toEqual([]);
        });

        test(`${f}: no literal colours in styles`, () => {
            const literal = lines.filter((l) => (/style|color|background|border/i).test(l) && (/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/).test(l) && !l.includes('DEFAULT_COLOR_FALLBACK'));
            expect(literal).toEqual([]);
        });
    }
});

const project: Project = {id: 'p', team_id: 't', identifier: 'P', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const label: Label = {id: 'l1', team_id: 't', name: 'Bug', color: '#377ae6', created_by: 'u', create_at: 1, update_at: 1};
const milestone: Milestone = {id: 'm1', project_id: 'p', name: 'v1', start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1};
const cal: Calendar = {id: 'c1', team_id: 't', owner_id: '', name: 'Team', color: '', created_by: 'u', create_at: 1, update_at: 1};

const sized = (el: HTMLElement) => {
    expect(el.style.height).toBe(sp.controlHeight32);
    expect(el.style.background).toBe(sp.panelBg);
};
const primary = (el: HTMLElement) => {
    expect(el.style.height).toBe(sp.controlHeight32);
    expect(el.style.background).toBe(sp.primary);
};
const title = (el: HTMLElement) => {
    expect(el.style.fontSize).toBe(sp.fontSize20);
    expect(el.style.fontWeight).toBe('600');
};

beforeEach(() => {
    resetState();
});

describe('create project modal', () => {
    test('controls and title', () => {
        render(
            <CreateProjectModal
                teamId='t'
                onCreated={jest.fn()}
                onClose={jest.fn()}
            />,
        );
        title(screen.getByRole('heading', {name: 'New project'}));
        sized(screen.getByLabelText('Identifier'));
        sized(screen.getByLabelText('Name'));
        sized(screen.getByRole('button', {name: 'Cancel'}));
        primary(screen.getByRole('button', {name: 'Create project'}));
        expect(screen.getByRole('button', {name: 'Create project'}).style.whiteSpace).toBe('nowrap');
    });
});

describe('meta manager', () => {
    test('controls, destructive and primary buttons, title', () => {
        dispatch({type: 'labelUpserted', label});
        render(
            <MetaManager
                project={project}
                onClose={jest.fn()}
            />,
        );
        title(screen.getByRole('heading', {name: 'Manage Tasks'}));
        sized(screen.getByLabelText('New label name'));
        sized(screen.getByRole('tab', {name: 'Milestones'}));
        const del = screen.getByRole('button', {name: 'Delete Bug'});
        sized(del);
        expect(del.style.color).toBe(sp.errorText);
        const add = screen.getByRole('button', {name: 'Add label'});
        primary(add);
        expect(add.style.whiteSpace).toBe('nowrap');
        expect(add.parentElement?.style.flexWrap).toBe('');
    });

    test('milestone date inputs use the control height', () => {
        dispatch({type: 'milestoneUpserted', milestone});
        render(
            <MetaManager
                project={project}
                onClose={jest.fn()}
            />,
        );
        fireEvent.click(screen.getByRole('tab', {name: 'Milestones'}));
        sized(screen.getByLabelText('Start date of v1'));
        sized(screen.getByLabelText('New milestone target date'));
    });
});

describe('event dialog', () => {
    test('controls and title', () => {
        render(
            <EventDialog
                mode='create'
                teamId='t'
                tz='UTC'
                calendars={[cal]}
                initial={{start: Date.UTC(2027, 1, 10, 9), end: Date.UTC(2027, 1, 10, 10)}}
                onSave={jest.fn()}
                onDelete={jest.fn()}
                onClose={jest.fn()}
            />,
        );
        title(screen.getByRole('dialog').querySelector('h3') as HTMLElement);
        sized(screen.getByLabelText('Title'));
        sized(screen.getByLabelText('Calendar'));
        sized(screen.getByRole('button', {name: 'Cancel'}));
        primary(screen.getByRole('button', {name: 'Create event'}));
    });
});

describe('meta picker select', () => {
    test('MetaSelect uses control.select', () => {
        render(
            <MetaSelect
                name='Milestone'
                value=''
                items={[milestone]}
                onChange={jest.fn()}
            />,
        );
        const sel = screen.getByRole('combobox');
        sized(sel);
        expect(sel.style.fontSize).toBe(control.select.fontSize);
    });
});
