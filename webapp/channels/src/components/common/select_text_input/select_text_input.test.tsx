// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.3.5: multiValueRemove no longer sets the compass-icons font. The remove
// control is react-select's own SVG cross and must still render.

import React from 'react';

import {render, screen, userEvent} from 'tests/react_testing_utils';

import SelectTextInput from './select_text_input';

function renderInput(value: string[], onChange = jest.fn()) {
    return render(
        <SelectTextInput
            id='sti'
            placeholder='Add values'
            value={value}
            handleNewSelection={jest.fn()}
            onChange={onChange}
        />,
    );
}

function removeButtons() {
    return screen.queryAllByRole('button', {name: /^Remove /});
}

describe('components/common/SelectTextInput: multi-value remove (3b.3.5)', () => {
    test('each value gets a remove control containing an svg', () => {
        renderInput(['alpha', 'beta']);
        const buttons = removeButtons();
        expect(buttons).toHaveLength(2);
        for (const button of buttons) {
            expect(button.querySelector('svg')).not.toBeNull();
        }
    });

    test('a single value (lower boundary) still gets its remove svg', () => {
        renderInput(['only']);
        expect(screen.getByText('only')).toBeInTheDocument();
        expect(removeButtons()).toHaveLength(1);
        expect(removeButtons()[0].querySelector('svg')).not.toBeNull();
    });

    test('no values renders no remove control and no stray glyph text', () => {
        const {container} = renderInput([]);
        expect(removeButtons()).toHaveLength(0);
        expect(screen.getByText('Add values')).toBeInTheDocument();

        // No private-use glyph characters leaked into the DOM text.
        expect(container.textContent).not.toMatch(/[-]|[\uDB80-\uDBFF]/);
    });

    test('the remove control is not styled with the compass font and has no text glyph', () => {
        renderInput(['alpha']);
        const button = removeButtons()[0];
        const compass = ['compass', 'icons'].join('-');

        // Proves the computed style sees the component's multiValueRemove styles,
        // so the fontFamily check below is meaningful.
        expect(window.getComputedStyle(button).fontSize).toBe('12px');
        expect(button.getAttribute('style') ?? '').not.toContain(compass);
        expect(window.getComputedStyle(button).fontFamily).not.toContain(compass);
        for (const el of [button, ...Array.from(button.querySelectorAll('*'))]) {
            expect(window.getComputedStyle(el).fontFamily).not.toContain(compass);
        }
        expect(button.textContent).toBe('');
    });

    test('clicking the svg remove control removes that value', async () => {
        const onChange = jest.fn();
        renderInput(['alpha', 'beta'], onChange);
        await userEvent.click(screen.getByRole('button', {name: 'Remove alpha'}));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange.mock.calls[0][0]).toEqual([{label: 'beta', value: 'beta'}]);
    });
});
