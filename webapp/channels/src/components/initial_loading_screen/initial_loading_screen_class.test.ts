// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {InitialLoadingScreenClass} from './initial_loading_screen_class';

jest.mock('utils/performance_telemetry', () => ({
    Measure: {SplashScreen: 'SplashScreen'},
    measureAndReport: jest.fn(),
}));

const template = fs.readFileSync(path.join(__dirname, 'initial_loading_screen_template.html'), 'utf8');

function fireAnimationEnd(animationName: string) {
    const event = new Event('animationend');
    Object.assign(event, {animationName});
    document.getElementById('initialPageLoadingAnimation')!.dispatchEvent(event);
}

describe('components/initial_loading_screen/InitialLoadingScreenClass', () => {
    let screenElement: HTMLElement;
    let removeSpy: jest.SpyInstance;
    let loader: InitialLoadingScreenClass;

    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = template;
        screenElement = document.getElementById('initialPageLoadingScreen')!;
        removeSpy = jest.spyOn(screenElement, 'remove');
        loader = new InitialLoadingScreenClass();
        loader.stop('test');
        jest.advanceTimersByTime(1000); // minimum loading time elapses, exit starts
    });

    afterEach(() => {
        jest.useRealTimers();
        document.body.innerHTML = '';
    });

    test('animationend with the pigeon shrink name destroys the loader', () => {
        fireAnimationEnd('LoadingAnimation__pigeon-shrink');
        expect(removeSpy).not.toHaveBeenCalled();

        jest.advanceTimersByTime(1000);
        expect(removeSpy).toHaveBeenCalledTimes(1);
    });

    test('animationend from another animation does not destroy it before the watchdog', () => {
        fireAnimationEnd('LoadingAnimation__pigeon-flap');
        jest.advanceTimersByTime(999);

        expect(removeSpy).not.toHaveBeenCalled();
    });

    test('the watchdog destroys the loader when animationend never fires', () => {
        jest.advanceTimersByTime(1000);

        expect(removeSpy).toHaveBeenCalledTimes(1);
    });

    test('destroy runs once when both animationend and the watchdog fire', () => {
        fireAnimationEnd('LoadingAnimation__pigeon-shrink');
        jest.advanceTimersByTime(5000);

        expect(removeSpy).toHaveBeenCalledTimes(1);
    });
});

describe('initial loading screen template', () => {
    const pigeonSource = fs.readFileSync(path.join(__dirname, '../pigeon_loader/pigeon_loader.tsx'), 'utf8');
    const pathData = (source: string) => Array.from(source.matchAll(/\sd=["']([^"']+)["']/g), (m) => m[1]);

    test('has the pigeon wings and no compass or product name', () => {
        expect(template).toContain('sp-pigeon__wing');
        expect(template).not.toMatch(/compass|mattermost/i);
    });

    test('path data matches the PigeonLoader component', () => {
        const expected = pathData(pigeonSource);

        expect(expected).toHaveLength(4);
        expect(pathData(template)).toEqual(expected);
    });
});
