// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {GlobalState} from '@mattermost/types/store';

import {isProductRailEnabled} from 'mattermost-redux/selectors/entities/general';

function stateWithConfig(config: Record<string, unknown>): GlobalState {
    return {
        entities: {
            general: {
                config,
                license: {},
            },
        },
    } as unknown as GlobalState;
}

describe('isProductRailEnabled', () => {
    it('returns true when FeatureFlagProductRail is "true" (server default)', () => {
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagProductRail: 'true'}))).toBe(true);
    });

    it('returns false when FeatureFlagProductRail is "false"', () => {
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagProductRail: 'false'}))).toBe(false);
    });

    // A missing key (old server, or config not loaded yet) keeps the old behaviour: rail off.
    it('returns false when FeatureFlagProductRail is missing', () => {
        expect(isProductRailEnabled(stateWithConfig({}))).toBe(false);
    });

    it('returns false when FeatureFlagProductRail is undefined', () => {
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagProductRail: undefined}))).toBe(false);
    });

    it('returns false for an empty string', () => {
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagProductRail: ''}))).toBe(false);
    });

    it('is strict: other truthy spellings are not enabled', () => {
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagProductRail: 'True'}))).toBe(false);
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagProductRail: 'TRUE'}))).toBe(false);
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagProductRail: '1'}))).toBe(false);
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagProductRail: ' true'}))).toBe(false);
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagProductRail: true}))).toBe(false);
    });

    it('ignores other feature flags', () => {
        expect(isProductRailEnabled(stateWithConfig({FeatureFlagPostAttributes: 'true'}))).toBe(false);
        expect(isProductRailEnabled(stateWithConfig({
            FeatureFlagProductRail: 'true',
            FeatureFlagPostAttributes: 'false',
        }))).toBe(true);
    });
});
