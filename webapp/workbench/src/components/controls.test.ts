// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {control} from './controls';

import {sp} from '../style_tokens';

const shared = {
    height: sp.controlHeight32,
    padding: `0 ${sp.space8}`,
    borderRadius: sp.radius4,
    font: 'inherit',
    fontSize: sp.fontSize14,
    whiteSpace: 'nowrap',
    boxSizing: 'border-box',
};

describe('control', () => {
    it.each(['input', 'select', 'button', 'buttonPrimary'] as const)('%s has the shared values', (name) => {
        expect(control[name]).toMatchObject(shared);
    });

    it.each(['input', 'select', 'button'] as const)('%s uses panel colours and a token border', (name) => {
        expect(control[name]).toMatchObject({
            border: `1px solid ${sp.border}`,
            background: sp.panelBg,
            color: sp.text,
        });
    });

    it('buttonPrimary uses the primary colours and no border', () => {
        expect(control.buttonPrimary).toMatchObject({background: sp.primary, color: sp.primaryText, border: 'none'});
    });

    it('buttons are clickable, fields are not', () => {
        expect(control.button.cursor).toBe('pointer');
        expect(control.buttonPrimary.cursor).toBe('pointer');
        expect(control.input).not.toHaveProperty('cursor');
        expect(control.select).not.toHaveProperty('cursor');
    });

    it('has no hex literal values', () => {
        for (const style of Object.values(control)) {
            for (const value of Object.values(style)) {
                expect(String(value)).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
            }
        }
    });
});
