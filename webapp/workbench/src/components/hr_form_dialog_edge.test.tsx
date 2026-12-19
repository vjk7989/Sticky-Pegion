// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void};
const deferred = <T, >(): Deferred<T> => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const ALL: FormField[] = [
    {key: 'job', label: 'Title', type: 'text', required: true, maxLength: 64},
    {key: 'start', label: 'Start date', type: 'date', maxLength: 10},
    {key: 'bio', label: 'Bio', type: 'textarea', maxLength: 500},
    {key: 'dept', label: 'Department', type: 'select', options: [{value: '', label: 'None'}, {value: 'd1', label: 'Sales'}, {value: 'd2', label: 'Ops'}]},
    {key: 'email', label: 'Email', type: 'text', disabled: true},
];

const open = ({
    fields = ALL, initial = {job: 'Dev'}, onSubmit = jest.fn().mockResolvedValue(undefined), title = 'Edit person',
}: {fields?: FormField[]; initial?: Record<string, string>; onSubmit?: jest.Mock; title?: string} = {}) => {
    const onClose = jest.fn();
    const utils = render(
        <FormDialog
            title={title}
            fields={fields}
            initial={initial}
            submitLabel='Save'
            onSubmit={onSubmit}
            onClose={onClose}
        />,
    );
    return {...utils, onSubmit, onClose};
};

const saveBtn = () => screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement;
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const form = () => screen.getByRole('dialog') as HTMLFormElement;

describe('H8.5 edge: ErrorBanner', () => {
    test('empty message renders nothing', () => {
        const {container} = render(<ErrorBanner message=''/>);
        expect(container.innerHTML).toBe('');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a message renders one alert with that text', () => {
        render(<ErrorBanner message='Boom'/>);
        const alerts = screen.getAllByRole('alert');
        expect(alerts.length).toBe(1);
        expect(alerts[0].textContent).toBe('Boom');
    });

    test('a whitespace message is not empty, so it renders', () => {
        render(<ErrorBanner message=' '/>);
        expect(screen.queryByRole('alert')).not.toBeNull();
    });
});

describe('H8.5 edge: FormDialog structure', () => {
    test('dialog is modal and labelled by its title heading', () => {
        open();
        const dlg = form();
        expect(dlg.getAttribute('aria-modal')).toBe('true');
        const labelId = dlg.getAttribute('aria-labelledby') ?? '';
        expect(labelId).not.toBe('');
        const heading = document.getElementById(labelId);
        expect(heading?.tagName).toBe('H2');
        expect(heading?.textContent).toBe('Edit person');
        expect(screen.getByRole('dialog', {name: 'Edit person'})).toBe(dlg);
    });

    test('every field has a label linked to its control, of the right kind', () => {
        open();
        expect(input('Title').tagName).toBe('INPUT');
        expect(input('Title').type).toBe('text');
        expect(input('Start date').tagName).toBe('INPUT');
        expect(input('Start date').type).toBe('date');
        expect(input('Bio').tagName).toBe('TEXTAREA');
        expect(input('Department').tagName).toBe('SELECT');
        expect(input('Email').tagName).toBe('INPUT');
    });

    test('select renders its options in order with values', () => {
        open({initial: {job: 'x', dept: 'd2'}});
        const sel = screen.getByLabelText('Department') as HTMLSelectElement;
        const opts = within(sel).getAllByRole('option') as HTMLOptionElement[];
        expect(opts.map((o) => [o.value, o.textContent])).toEqual([['', 'None'], ['d1', 'Sales'], ['d2', 'Ops']]);
        expect(sel.value).toBe('d2');
    });

    test('select without options renders an empty select, not a crash', () => {
        open({fields: [{key: 'k', label: 'Kind', type: 'select'}], initial: {}});
        const sel = screen.getByLabelText('Kind') as HTMLSelectElement;
        expect(sel.options.length).toBe(0);
    });

    test('maxLength is set on text, date and textarea; absent when not given', () => {
        open();
        expect(input('Title').maxLength).toBe(64);
        expect(input('Start date').maxLength).toBe(10);
        expect((screen.getByLabelText('Bio') as HTMLTextAreaElement).maxLength).toBe(500);
        expect(input('Email').hasAttribute('maxlength')).toBe(false);
    });

    test('disabled is honoured; other fields stay enabled', () => {
        open();
        expect(input('Email').disabled).toBe(true);
        expect(input('Title').disabled).toBe(false);
        expect((screen.getByLabelText('Department') as HTMLSelectElement).disabled).toBe(false);
    });

    test('disabled applies to textarea and select too', () => {
        open({fields: [
            {key: 'a', label: 'A', type: 'textarea', disabled: true},
            {key: 'b', label: 'B', type: 'select', disabled: true, options: [{value: 'x', label: 'X'}]},
            {key: 'c', label: 'C', type: 'date', disabled: true},
        ],
        initial: {}});
        expect((screen.getByLabelText('A') as HTMLTextAreaElement).disabled).toBe(true);
        expect((screen.getByLabelText('B') as HTMLSelectElement).disabled).toBe(true);
        expect(input('C').disabled).toBe(true);
    });

    test('initial values fill every control; missing keys give empty strings', () => {
        open({initial: {job: 'Lead', start: '2026-01-05', bio: 'line1\nline2', email: 'a@b.c'}});
        expect(input('Title').value).toBe('Lead');
        expect(input('Start date').value).toBe('2026-01-05');
        expect((screen.getByLabelText('Bio') as HTMLTextAreaElement).value).toBe('line1\nline2');
        expect(input('Email').value).toBe('a@b.c');
        expect((screen.getByLabelText('Department') as HTMLSelectElement).value).toBe('');
    });

    test('empty initial object: every control is empty', () => {
        open({initial: {}});
        for (const l of ['Title', 'Start date', 'Bio', 'Email']) {
            expect(input(l).value).toBe('');
        }
    });

    test('empty field list renders only title and buttons', () => {
        open({fields: [], initial: {a: 'b'}});
        expect(form().querySelectorAll('input, textarea, select').length).toBe(0);
        expect(saveBtn().disabled).toBe(false);
    });

    test('two dialogs at once keep distinct ids: labels link to their own inputs', () => {
        open({initial: {job: 'One'}, title: 'First'});
        open({initial: {job: 'Two'}, title: 'Second'});
        const first = screen.getByRole('dialog', {name: 'First'});
        const second = screen.getByRole('dialog', {name: 'Second'});
        expect((within(first).getByLabelText('Title') as HTMLInputElement).value).toBe('One');
        expect((within(second).getByLabelText('Title') as HTMLInputElement).value).toBe('Two');
        expect(first.getAttribute('aria-labelledby')).not.toBe(second.getAttribute('aria-labelledby'));
    });

    // HR forms have a job "title" field: its input id must not collide with the dialog heading id.
    test('a field keyed "title" keeps its label linked to its own input, not the heading', () => {
        open({fields: [{key: 'title', label: 'Job title', type: 'text'}], initial: {title: 'Lead'}});
        const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(input('Job title').value).toBe('Lead');
        expect(screen.getByRole('dialog').getAttribute('aria-labelledby')).toBe(screen.getByRole('heading').id);
    });

    test('Cancel has focus on open', () => {
        open();
        expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Cancel'}));
    });
});

describe('H8.5 edge: submit behaviour', () => {
    test('whitespace-only in any required field (tabs, newlines) keeps submit disabled', () => {
        open({fields: [
            {key: 'a', label: 'A', type: 'text', required: true},
            {key: 'b', label: 'B', type: 'textarea', required: true},
        ],
        initial: {a: 'ok', b: '\t\n '}});
        expect(saveBtn().disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('B'), {target: {value: ' x '}});
        expect(saveBtn().disabled).toBe(false);
        fireEvent.change(screen.getByLabelText('A'), {target: {value: ''}});
        expect(saveBtn().disabled).toBe(true);
    });

    test('a required select with an empty value blocks submit', () => {
        open({fields: [{key: 'd', label: 'Dept', type: 'select', required: true, options: [{value: '', label: 'Pick'}, {value: 'd1', label: 'Sales'}]}], initial: {}});
        expect(saveBtn().disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Dept'), {target: {value: 'd1'}});
        expect(saveBtn().disabled).toBe(false);
    });

    test('Enter-submitting the form while a required field is blank does not call onSubmit', async () => {
        const {onSubmit} = open({initial: {job: '   '}});
        fireEvent.submit(form());
        await act(async () => {});
        expect(onSubmit).not.toHaveBeenCalled();
    });

    test('optional blank fields do not block submit', () => {
        open({fields: [{key: 'n', label: 'Note', type: 'text'}], initial: {}});
        expect(saveBtn().disabled).toBe(false);
    });

    test('submit is disabled while pending and re-enabled after reject', async () => {
        const d = deferred<void>();
        open({onSubmit: jest.fn(() => d.promise)});
        fireEvent.click(saveBtn());
        expect(saveBtn().disabled).toBe(true);
        await act(async () => d.reject(new Error('x')));
        expect(saveBtn().disabled).toBe(false);
    });

    test('double Enter (two form submits) calls onSubmit once', async () => {
        const d = deferred<void>();
        const {onSubmit, onClose} = open({onSubmit: jest.fn(() => d.promise)});
        fireEvent.submit(form());
        fireEvent.submit(form());
        expect(onSubmit).toHaveBeenCalledTimes(1);
        await act(async () => d.resolve());
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    test('double click on Save calls onSubmit once', async () => {
        const d = deferred<void>();
        const {onSubmit} = open({onSubmit: jest.fn(() => d.promise)});
        fireEvent.click(saveBtn());
        fireEvent.click(saveBtn());
        expect(onSubmit).toHaveBeenCalledTimes(1);
        await act(async () => d.resolve());
    });

    test('onSubmit receives all current values, only for declared fields', async () => {
        const {onSubmit, onClose} = open({initial: {job: 'Dev', stray: 'zzz', email: 'e@x'}});
        fireEvent.change(input('Title'), {target: {value: 'Lead'}});
        fireEvent.change(input('Start date'), {target: {value: '2026-02-03'}});
        fireEvent.change(screen.getByLabelText('Bio'), {target: {value: 'hi'}});
        fireEvent.change(screen.getByLabelText('Department'), {target: {value: 'd1'}});
        fireEvent.click(saveBtn());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit.mock.calls[0][0]).toEqual({job: 'Lead', start: '2026-02-03', bio: 'hi', dept: 'd1', email: 'e@x'});
    });

    test('values are passed untrimmed', async () => {
        const {onSubmit, onClose} = open({fields: [{key: 'a', label: 'A', type: 'text', required: true}], initial: {a: '  pad  '}});
        fireEvent.click(saveBtn());
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(onSubmit.mock.calls[0][0]).toEqual({a: '  pad  '});
    });

    test.each([
        ['a non-Error string', 'plain string'],
        ['an Error with an empty message', new Error('')],
        ['undefined', undefined],
        ['a plain object with a message', {message: 'looks like error'}],
    ])('reject with %s shows "Something went wrong"', async (_name, reason) => {
        const {onClose} = open({onSubmit: jest.fn().mockRejectedValue(reason)});
        fireEvent.click(saveBtn());
        expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong');
        expect(onClose).not.toHaveBeenCalled();
        expect(saveBtn().disabled).toBe(false);
    });

    test('reject keeps every typed value, including select and date', async () => {
        open({onSubmit: jest.fn().mockRejectedValue(new Error('Server says no'))});
        fireEvent.change(input('Start date'), {target: {value: '2026-03-04'}});
        fireEvent.change(screen.getByLabelText('Department'), {target: {value: 'd2'}});
        fireEvent.click(saveBtn());
        expect((await screen.findByRole('alert')).textContent).toBe('Server says no');
        expect(input('Title').value).toBe('Dev');
        expect(input('Start date').value).toBe('2026-03-04');
        expect((screen.getByLabelText('Department') as HTMLSelectElement).value).toBe('d2');
    });

    test('a retry clears the old error while pending, and a second reject shows the new one', async () => {
        const first = deferred<void>();
        const second = deferred<void>();
        const onSubmit = jest.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const {onClose} = open({onSubmit});
        fireEvent.click(saveBtn());
        await act(async () => first.reject(new Error('one')));
        expect(screen.getByRole('alert').textContent).toBe('one');
        fireEvent.click(saveBtn());
        expect(screen.queryByRole('alert')).toBeNull();
        await act(async () => second.reject(new Error('two')));
        expect(screen.getByRole('alert').textContent).toBe('two');
        expect(onSubmit).toHaveBeenCalledTimes(2);
        expect(onClose).not.toHaveBeenCalled();
    });

    test('retry after reject succeeds and closes once', async () => {
        const onSubmit = jest.fn().mockRejectedValueOnce(new Error('one')).mockResolvedValueOnce(undefined);
        const {onClose} = open({onSubmit});
        fireEvent.click(saveBtn());
        await screen.findByRole('alert');
        fireEvent.click(saveBtn());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(onSubmit).toHaveBeenCalledTimes(2);
    });

    test('onClose is not called before onSubmit resolves', async () => {
        const d = deferred<void>();
        const {onClose} = open({onSubmit: jest.fn(() => d.promise)});
        fireEvent.click(saveBtn());
        await act(async () => {});
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => d.resolve());
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe('H8.5 edge: closing', () => {
    test('Escape from inside an input bubbles to the form and closes without submitting', () => {
        const {onSubmit, onClose} = open();
        fireEvent.keyDown(input('Title'), {key: 'Escape'});
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    test('other keys do not close', () => {
        const {onClose} = open();
        fireEvent.keyDown(form(), {key: 'Enter'});
        fireEvent.keyDown(form(), {key: 'a'});
        expect(onClose).not.toHaveBeenCalled();
    });

    test('Cancel does not submit even with valid values', () => {
        const {onSubmit, onClose} = open();
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    test('while pending, Escape and Cancel do not close, Cancel is disabled; resolve closes exactly once', async () => {
        const d = deferred<void>();
        const {onSubmit, onClose} = open({onSubmit: jest.fn(() => d.promise)});
        fireEvent.click(saveBtn());
        const cancel = screen.getByRole('button', {name: 'Cancel'}) as HTMLButtonElement;
        expect(cancel.disabled).toBe(true);
        fireEvent.keyDown(form(), {key: 'Escape'});
        fireEvent.keyDown(input('Title'), {key: 'Escape'});
        fireEvent.click(cancel);
        expect(onClose).not.toHaveBeenCalled();
        expect(onSubmit).toHaveBeenCalledTimes(1);
        await act(async () => d.resolve());
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    test('after a reject, Cancel is enabled again and Escape closes', async () => {
        const d = deferred<void>();
        const {onClose} = open({onSubmit: jest.fn(() => d.promise)});
        fireEvent.click(saveBtn());
        await act(async () => d.reject(new Error('no')));
        expect((screen.getByRole('button', {name: 'Cancel'}) as HTMLButtonElement).disabled).toBe(false);
        fireEvent.keyDown(form(), {key: 'Escape'});
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe('H8.5 edge: guard', () => {
    const src = fs.readFileSync(path.join(__dirname, 'hr_form_dialog.tsx'), 'utf8');

    test('exactly one sp.errorText use, as a text colour', () => {
        expect([...src.matchAll(/\bsp\.errorText\b/g)].length).toBe(1);
        expect([...src.matchAll(/\bcolor:\s*sp\.errorText\b/g)].length).toBe(1);
    });

    test('no toLocale*String', () => {
        expect(src).not.toMatch(/toLocale\w*String/);
    });
});
