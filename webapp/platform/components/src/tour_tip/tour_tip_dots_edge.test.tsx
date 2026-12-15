// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React, {type ComponentProps} from 'react';

import {TourTip} from './tour_tip';

import {wrapIntl} from '../testUtils';

type TourTipProps = ComponentProps<typeof TourTip>;

const KEY_WARNING = /unique "key" prop/;

// TourTip renders one dot per tourSteps entry except the last (the FINISH entry).
function makeSteps(dotCount: number): Record<string, number> {
    const steps: Record<string, number> = {};
    for (let i = 0; i < dotCount; i++) {
        steps['STEP_' + i] = i;
    }
    steps.FINISH = dotCount;
    return steps;
}

function buildTip(overrideProps: Partial<TourTipProps> = {}) {
    const props: TourTipProps = {
        show: true,
        screen: <span>{'Tip body'}</span>,
        title: <span>{'Tip title'}</span>,
        step: 0,
        overlayPunchOut: null,
        singleTip: false,
        showOptOut: false,
        nextBtn: <button>{'Next'}</button>,
        ...overrideProps,
    };
    return wrapIntl(<TourTip {...props}/>);
}

function rings() {
    return Array.from(document.querySelectorAll<HTMLElement>('.tour-tip__dot-ring'));
}

function dots() {
    return Array.from(document.querySelectorAll<HTMLElement>('.tour-tip__dot'));
}

function activeIndexes() {
    return dots().
        map((dot, i) => (dot.classList.contains('active') ? i : -1)).
        filter((i) => i >= 0);
}

function activeRingIndexes() {
    return rings().
        map((ring, i) => (ring.classList.contains('tour-tip__dot-ring-active') ? i : -1)).
        filter((i) => i >= 0);
}

// Reads the React key of the fiber that rendered a DOM node.
function reactKey(node: Element): string | null {
    const fiberProp = Object.keys(node).find((k) => k.startsWith('__reactFiber$'));
    if (!fiberProp) {
        throw new Error('no React fiber on node');
    }
    return (node as unknown as Record<string, {key: string | null}>)[fiberProp].key;
}

describe('TourTip step dots (key placement edge cases)', () => {
    let errorSpy: jest.SpyInstance;

    beforeAll(() => {
        global.ResizeObserver = class ResizeObserver {
            observe() {/* no-op */}
            unobserve() {/* no-op */}
            disconnect() {/* no-op */}
        };
    });

    beforeEach(() => {
        errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        errorSpy.mockRestore();
    });

    function keyWarnings() {
        return errorSpy.mock.calls.filter((call) => call.some((arg: unknown) => typeof arg === 'string' && KEY_WARNING.test(arg)));
    }

    test('the key warning detector catches a keyless list (control)', () => {
        const KeylessList = () => (
            <div>
                {[0, 1].map((n) => <span data-n={n}/>)}
            </div>
        );
        render(<KeylessList/>);
        expect(keyWarnings().length).toBeGreaterThan(0);
    });

    test.each([
        [1, 0],
        [2, 1],
        [10, 9],
    ])('renders %i dot(s) with active dot %i and no key warning', async (dotCount, step) => {
        render(buildTip({tourSteps: makeSteps(dotCount), step}));
        await screen.findByText('Tip title');

        expect(rings()).toHaveLength(dotCount);
        expect(dots()).toHaveLength(dotCount);
        expect(activeIndexes()).toEqual([step]);
        expect(activeRingIndexes()).toEqual([step]);
        expect(keyWarnings()).toHaveLength(0);
    });

    test('puts key "dotactive" + index on the outer ring div and none on the inner link', async () => {
        render(buildTip({tourSteps: makeSteps(4), step: 2}));
        await screen.findByText('Tip title');

        const outerKeys = rings().map(reactKey);
        expect(outerKeys).toEqual(['dotactive0', 'dotactive1', 'dotactive2', 'dotactive3']);
        expect(new Set(outerKeys).size).toBe(outerKeys.length);
        dots().forEach((dot) => expect(reactKey(dot)).toBeNull());
        expect(dots().map((d) => d.getAttribute('data-screen'))).toEqual(['0', '1', '2', '3']);
    });

    test('keys stay unique when tourSteps has duplicate values (keys come from the index)', async () => {
        render(buildTip({tourSteps: {A: 0, B: 0, C: 0, FINISH: 0}, step: 0}));
        await screen.findByText('Tip title');

        const outerKeys = rings().map(reactKey);
        expect(outerKeys).toEqual(['dotactive0', 'dotactive1', 'dotactive2']);
        expect(keyWarnings()).toHaveLength(0);
    });

    test('moves the active dot first -> middle -> last on rerender without leftovers or key warnings', async () => {
        const tourSteps = makeSteps(5);
        const {rerender} = render(buildTip({tourSteps, step: 0}));
        await screen.findByText('Tip title');
        expect(activeIndexes()).toEqual([0]);

        rerender(buildTip({tourSteps, step: 2}));
        expect(dots()).toHaveLength(5);
        expect(activeIndexes()).toEqual([2]);
        expect(activeRingIndexes()).toEqual([2]);

        rerender(buildTip({tourSteps, step: 4}));
        expect(dots()).toHaveLength(5);
        expect(activeIndexes()).toEqual([4]);
        expect(activeRingIndexes()).toEqual([4]);

        expect(keyWarnings()).toHaveLength(0);
    });

    test('shrinking and growing tourSteps on rerender leaves no extra dots behind', async () => {
        const {rerender} = render(buildTip({tourSteps: makeSteps(10), step: 9}));
        await screen.findByText('Tip title');
        expect(dots()).toHaveLength(10);

        rerender(buildTip({tourSteps: makeSteps(2), step: 1}));
        expect(dots()).toHaveLength(2);
        expect(rings().map(reactKey)).toEqual(['dotactive0', 'dotactive1']);
        expect(activeIndexes()).toEqual([1]);

        rerender(buildTip({tourSteps: makeSteps(3), step: 0}));
        expect(dots()).toHaveLength(3);
        expect(activeIndexes()).toEqual([0]);
        expect(keyWarnings()).toHaveLength(0);
    });

    test('marks no dot active when step is the FINISH index or out of range', async () => {
        const tourSteps = makeSteps(3);
        const {rerender} = render(buildTip({tourSteps, step: 3}));
        await screen.findByText('Tip title');
        expect(dots()).toHaveLength(3);
        expect(activeIndexes()).toEqual([]);

        rerender(buildTip({tourSteps, step: -1}));
        expect(activeIndexes()).toEqual([]);
        expect(activeRingIndexes()).toEqual([]);
    });

    test.each([
        ['singleTip is true', {singleTip: true, tourSteps: makeSteps(3)}],
        ['tourSteps is undefined', {tourSteps: undefined}],
        ['tourSteps is empty', {tourSteps: {}}],
        ['tourSteps has only the FINISH entry', {tourSteps: {FINISH: 0}}],
    ])('renders no dots when %s', async (_label, overrides) => {
        render(buildTip(overrides as Partial<TourTipProps>));
        await screen.findByText('Tip title');

        expect(dots()).toHaveLength(0);
        expect(rings()).toHaveLength(0);
        expect(keyWarnings()).toHaveLength(0);
    });

    test.each([0, 1, 9])('clicking dot %i calls handleJump with that step', async (target) => {
        const handleJump = jest.fn();
        render(buildTip({tourSteps: makeSteps(10), step: 0, handleJump}));
        await screen.findByText('Tip title');

        fireEvent.click(dots()[target]);

        expect(handleJump).toHaveBeenCalledTimes(1);
        expect(handleJump.mock.calls[0][1]).toBe(target);
        expect(handleJump.mock.calls[0][0]).toHaveProperty('type', 'click');
    });

    test('clicking a dot after a rerender uses the dot index, not a stale step', async () => {
        const handleJump = jest.fn();
        const tourSteps = makeSteps(4);
        const {rerender} = render(buildTip({tourSteps, step: 0, handleJump}));
        await screen.findByText('Tip title');

        rerender(buildTip({tourSteps, step: 3, handleJump}));
        fireEvent.click(dots()[1]);

        expect(handleJump).toHaveBeenCalledTimes(1);
        expect(handleJump.mock.calls[0][1]).toBe(1);
    });

    test('clicking a dot without handleJump does not throw', async () => {
        render(buildTip({tourSteps: makeSteps(2), step: 0, handleJump: undefined}));
        await screen.findByText('Tip title');

        expect(() => fireEvent.click(dots()[1])).not.toThrow();
    });
});
