// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import {FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';

const fields: FormField[] = [
    {key: 'name', label: 'Name', type: 'text', required: true},
    {key: 'notes', label: 'Notes', type: 'textarea'},
];

function setup(onSubmit = jest.fn().mockResolvedValue(undefined), initial: Record<string, string> = {name: 'Ann'}) {
    const onClose = jest.fn();
    render(
        <FormDialog
            title='Edit'
            fields={fields}
            initial={initial}
            submitLabel='Save'
            onSubmit={onSubmit}
            onClose={onClose}
        />,
    );
    return {onSubmit, onClose};
}

describe('FormDialog', () => {
    test('renders labelled fields with initial values', () => {
        setup();
        expect(screen.getByRole('dialog', {name: 'Edit'})).toBeTruthy();
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Ann');
        expect((screen.getByLabelText('Notes') as HTMLInputElement).value).toBe('');
    });

    test('a blank required field disables submit', () => {
        setup(undefined, {});
        expect((screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: '  '}});
        expect((screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Bo'}});
        expect((screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement).disabled).toBe(false);
    });

    test('a rejected submit shows the message and keeps values', async () => {
        const {onClose} = setup(jest.fn().mockRejectedValue(new Error('nope')));
        fireEvent.change(screen.getByLabelText('Notes'), {target: {value: 'keep'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect((await screen.findByRole('alert')).textContent).toBe('nope');
        expect((screen.getByLabelText('Notes') as HTMLInputElement).value).toBe('keep');
        expect((screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement).disabled).toBe(false);
        expect(onClose).not.toHaveBeenCalled();
    });

    test('a resolved submit closes', async () => {
        const {onSubmit, onClose} = setup();
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(onSubmit).toHaveBeenCalledWith({name: 'Ann', notes: ''});
    });

    test('Cancel and Escape close', () => {
        const {onClose} = setup();
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
        expect(onClose).toHaveBeenCalledTimes(2);
    });
});
