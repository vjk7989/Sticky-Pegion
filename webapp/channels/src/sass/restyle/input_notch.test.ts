// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import path from 'node:path';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.7.30: the floating-label notch is the label painting a panel-coloured box over the fieldset border. The
// error state may recolour the legend but must not change what opens the notch: background, width, padding,
// stacking, position and the visibility of the label text.

const INPUT_FILE = path.resolve(__dirname, '../../components/widgets/inputs/input/input.scss');
const css = compileScss(INPUT_FILE);

const LEGEND = '.Input_container .Input_legend';
const LEGEND_FOCUS = '.Input_container .Input_legend___focus';
const ERROR_LEGEND = '.Input_container .Input_fieldset___error .Input_legend';
const ERROR_FOCUS_LEGEND = '.Input_container .Input_fieldset___error:focus-within .Input_legend';
const ERROR_FIELDSET = '.Input_container .Input_fieldset___error';

const NOTCH_PROPS = ['background', 'background-color', 'width', 'padding', 'margin', 'margin-left', 'z-index', 'position', 'top', 'display', 'opacity', 'transform', 'visibility'];

function props(selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

describe('3b.7.30 AC: error-state notch matches the normal-state notch', () => {
    test('the normal legend paints a token background over the border with width auto', () => {
        const n = props(LEGEND);
        expect(n['background-color']).toBe('var(--sp-panel-bg)');
        expect(n.width).toBe('auto');
        expect(n.padding).toBe('0 4px');
        expect(n['z-index']).toBe('1');
        expect(n.position).toBe('absolute');
    });

    test.each([ERROR_LEGEND, ERROR_FOCUS_LEGEND])('%s touches no notch property', (selector) => {
        const e = props(selector);
        for (const p of NOTCH_PROPS) {
            expect(e[p]).toBeUndefined();
        }
        expect(e.color).toBe('var(--sp-danger-text)');
    });

    test('the error fieldset only recolours border, colour and focus ring', () => {
        for (const sel of [ERROR_FIELDSET, `${ERROR_FIELDSET}:focus-within`, `${ERROR_FIELDSET}:hover`]) {
            const e = props(sel);
            for (const p of NOTCH_PROPS) {
                expect(e[p]).toBeUndefined();
            }
        }
    });

    test('the focus legend keeps its padding and shows the text span (opacity 1, no transform offset)', () => {
        const f = props(LEGEND_FOCUS);
        expect(f.padding).toBe(props(LEGEND).padding);
        expect(f.opacity).toBe('1');
        expect(f.transform).toBe('translateY(0)');
    });

    test('no error rule hides the legend', () => {
        for (const sel of [ERROR_LEGEND, ERROR_FOCUS_LEGEND]) {
            const e = props(sel);
            expect(e.display).not.toBe('none');
            expect(e.opacity).not.toBe('0');
            expect(e.visibility).not.toBe('hidden');
        }
    });
});
