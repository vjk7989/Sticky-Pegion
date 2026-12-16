// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.5: the create-project modal uses overlay, panelBg, text, shadowModal and errorText.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import CreateProjectModal from './create_project_modal';

import * as client from '../client';
import {sp} from '../style_tokens';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    createProject: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

beforeEach(() => {
    jest.resetAllMocks();
});

const setup = () => {
    const onCreated = jest.fn();
    render(
        <CreateProjectModal
            teamId='t'
            onCreated={onCreated}
            onClose={jest.fn()}
        />,
    );
    return onCreated;
};

const dialog = () => screen.getByRole('dialog', {name: 'New project'});
const submit = () => fireEvent.click(screen.getByRole('button', {name: 'Create project'}));

describe('scrim and dialog', () => {
    test('scrim background is sp.overlay, fixed and full-screen', () => {
        setup();
        const scrim = dialog().parentElement as HTMLElement;
        expect(scrim.style.background).toBe(sp.overlay);
        expect(scrim.style.position).toBe('fixed');
    });

    test('dialog: panelBg, text, shadowModal, radius8, padding space24', () => {
        setup();
        const d = dialog();
        expect(d.style.background).toBe(sp.panelBg);
        expect(d.style.color).toBe(sp.text);
        expect(d.style.boxShadow).toBe(sp.shadowModal);
        expect(d.style.borderRadius).toBe(sp.radius8);
        expect(d.style.padding).toBe(sp.space24);
    });

    test('overlay and shadowModal are the new tokens, distinct from the popup shadow', () => {
        expect(sp.overlay).toBe('var(--sp-modal-overlay)');
        expect(sp.shadowModal).toBe('var(--sp-shadow-modal)');
        expect(sp.shadowModal).not.toBe(sp.shadowPopup);
    });
});

describe('fields', () => {
    test('inputs and the textarea have a solid 1px sp.border border (control.input), radius4, padding 0 space8 (textarea space6 space8)', () => {
        setup();
        const fields = [...dialog().querySelectorAll('input, textarea')] as HTMLElement[];
        expect(fields).toHaveLength(3);
        for (const f of fields) {
            expect(f.style.border).toBe(`1px solid ${sp.border}`);
            expect(f.style.borderRadius).toBe(sp.radius4);
            expect(f.style.padding).toBe(f.tagName === 'TEXTAREA' ? `${sp.space6} ${sp.space8}` : `0 ${sp.space8}`);
        }
    });

    test('labels use gap space4 and marginBottom space12', () => {
        setup();
        const label = screen.getByText('Identifier').closest('label') as HTMLElement;
        expect(label.style.gap).toBe(sp.space4);
        expect(label.style.marginBottom).toBe(sp.space12);
    });

    test('actions row: gap space8, marginTop space16', () => {
        setup();
        const row = screen.getByRole('button', {name: 'Cancel'}).parentElement as HTMLElement;
        expect(row.style.gap).toBe(sp.space8);
        expect(row.style.marginTop).toBe(sp.space16);
    });
});

describe('errors', () => {
    test('no error is shown before submit', () => {
        setup();
        expect(screen.queryByText(/Identifier must be/)).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('empty submit: both field errors are errorText at fontSize12; nothing is sent', () => {
        setup();
        submit();
        for (const re of [/Identifier must be 2-5 letters/, /Name is required/]) {
            const e = screen.getByText(re);
            expect(e.style.color).toBe(sp.errorText);
            expect(e.style.fontSize).toBe(sp.fontSize12);
        }
        expect(mocked.createProject).not.toHaveBeenCalled();
    });

    test('server error alert is errorText at fontSize12', async () => {
        mocked.createProject.mockRejectedValue(new Error('taken'));
        setup();
        const [identifier, name] = [...dialog().querySelectorAll('input')];
        fireEvent.change(identifier, {target: {value: 'ab'}});
        fireEvent.change(name, {target: {value: 'Alpha'}});
        submit();
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe('taken');
        expect(alert.style.color).toBe(sp.errorText);
        expect(alert.style.fontSize).toBe(sp.fontSize12);
    });
});
