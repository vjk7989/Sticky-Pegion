// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

type IndexModule = typeof import('./index');
type RecorderModule = typeof import('./recorder');
type Initialize = InstanceType<IndexModule['Plugin']>['initialize'];
type Action = (channel: {id: string; team_id: string; display_name: string}) => void;

const newRegistry = () => ({registerProduct: jest.fn(), registerRootComponent: jest.fn(), registerChannelHeaderButtonAction: jest.fn()});
const actionOf = (registry: ReturnType<typeof newRegistry>) => registry.registerChannelHeaderButtonAction.mock.calls[0][1] as Action;
const storeOf = (getState: () => unknown) => ({getState}) as unknown as Parameters<Initialize>[1];
const town = {id: 'c1', team_id: 't1', display_name: 'Town Square'};

function setBrowser(mediaRecorder: unknown, mediaDevices: unknown) {
    Object.assign(window, {MediaRecorder: mediaRecorder});
    Object.defineProperty(navigator, 'mediaDevices', {configurable: true, value: mediaDevices});
}

// The real recorder module, with openRecorder watched.
function load() {
    window.registerPlugin = jest.fn();
    let index: IndexModule | undefined;
    let recorder: RecorderModule | undefined;
    const openRecorder = jest.fn();
    jest.isolateModules(() => {
        jest.doMock('./recorder', () => {
            const actual = jest.requireActual<RecorderModule>('./recorder');
            openRecorder.mockImplementation(actual.openRecorder);
            return {...actual, openRecorder};
        });
        recorder = require('./recorder') as RecorderModule;
        index = require('./index') as IndexModule;
    });
    return {plugin: new index!.Plugin(), recorder: recorder!, openRecorder};
}

beforeEach(() => setBrowser(function MediaRecorder() {}, {getDisplayMedia: jest.fn()}));

afterEach(() => {
    delete (window as {MediaRecorder?: unknown}).MediaRecorder;
    delete (navigator as {mediaDevices?: unknown}).mediaDevices;
});

test.each([
    ['without MediaRecorder', undefined, {getDisplayMedia: () => {}}],
    ['with a MediaRecorder that is no constructor', {}, {getDisplayMedia: () => {}}],
    ['on plain http, without mediaDevices', () => {}, undefined],
    ['on a phone, without getDisplayMedia', () => {}, {getUserMedia: () => {}}],
])('registers no recorder %s, and still all products', (_, mediaRecorder, mediaDevices) => {
    setBrowser(mediaRecorder, mediaDevices);
    const registry = newRegistry();
    load().plugin.initialize(registry);
    expect(registry.registerRootComponent).not.toHaveBeenCalled();
    expect(registry.registerChannelHeaderButtonAction).not.toHaveBeenCalled();
    expect(registry.registerProduct).toHaveBeenCalledTimes(13);
});

test('with support there are still 13 products, and the recorder is not one of them', () => {
    const registry = newRegistry();
    load().plugin.initialize(registry);
    expect(registry.registerProduct).toHaveBeenCalledTimes(13);
    expect(registry.registerProduct.mock.calls.filter((args) => (/record/i).test(`${args[0]} ${args[2]}`))).toEqual([]);
    expect(registry.registerChannelHeaderButtonAction).toHaveBeenCalledTimes(1);
});

test.each(['registerRootComponent', 'registerChannelHeaderButtonAction'] as const)('a host without %s still gets the rest', (missing) => {
    const rest: Partial<ReturnType<typeof newRegistry>> = newRegistry();
    delete rest[missing];
    const registerReconnectHandler = jest.fn();
    load().plugin.initialize({...rest, registerReconnectHandler});
    const present = missing === 'registerRootComponent' ? rest.registerChannelHeaderButtonAction : rest.registerRootComponent;
    expect(present).toHaveBeenCalledTimes(1);
    expect(registerReconnectHandler).toHaveBeenCalledTimes(1); // the last registration ran
});

test.each([
    ['a direct message', {id: 'd1', team_id: '', display_name: 'sysadmin'}, {id: 'd1', teamId: '', name: 'sysadmin'}],
    ['a group message', {id: 'g1', team_id: '', display_name: 'ann, bob, cy'}, {id: 'g1', teamId: '', name: 'ann, bob, cy'}],
    ['a group message without loaded names', {id: 'g2', team_id: '', display_name: ''}, {id: 'g2', teamId: '', name: 'this conversation'}],
    ['a script-like name', {...town, display_name: '<b>x</b>'}, {id: 'c1', teamId: 't1', name: '<b>x</b>'}],
])('the button opens the recorder for %s', (_, channel, expected) => {
    const registry = newRegistry();
    const {plugin, recorder} = load();
    plugin.initialize(registry, storeOf(() => ({})));
    actionOf(registry)(channel);
    expect(recorder.getRecorderState()).toMatchObject({phase: 'ready', channel: expected});
});

test('the file limit is read at each click, as text or as a number', () => {
    let maximum: unknown = '1000';
    const registry = newRegistry();
    const {plugin, openRecorder} = load();
    plugin.initialize(registry, storeOf(() => ({entities: {general: {config: {MaxFileSize: maximum}}}})));
    const click = () => {
        actionOf(registry)(town);
        return openRecorder.mock.lastCall[1];
    };
    expect(click()).toBe(1000);
    maximum = '52428800';
    expect(click()).toBe(52428800);
    maximum = 2000;
    expect(click()).toBe(2000);
});

test.each([
    ['no store', undefined],
    ['an empty state', storeOf(() => ({}))],
    ['no state', storeOf(() => undefined)],
    ['a config without the limit', storeOf(() => ({entities: {general: {config: {}}}}))],
])('the button still opens the recorder with %s', (_, store) => {
    const registry = newRegistry();
    const {plugin, recorder, openRecorder} = load();
    plugin.initialize(registry, store);
    actionOf(registry)(town);
    expect(recorder.getRecorderState().phase).toBe('ready');
    expect(openRecorder.mock.lastCall[1] || 0).toBe(0); // nothing usable, so the recorder's own maximum applies
});

test('a second initialize registers once with its own registry and shares the one open recorder', () => {
    const [first, second] = [newRegistry(), newRegistry()];
    const {plugin, recorder} = load();
    plugin.initialize(first);
    plugin.initialize(second);
    for (const registry of [first, second]) {
        expect(registry.registerRootComponent).toHaveBeenCalledTimes(1);
        expect(registry.registerChannelHeaderButtonAction).toHaveBeenCalledTimes(1);
    }
    expect(second.registerRootComponent.mock.calls).toEqual(first.registerRootComponent.mock.calls);

    actionOf(first)(town);
    actionOf(second)({id: 'c2', team_id: 't1', display_name: 'Other'});
    expect(recorder.getRecorderState().channel).toEqual({id: 'c1', teamId: 't1', name: 'Town Square'});
});
