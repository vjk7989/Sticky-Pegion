// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import {addComment, applyDocSaved, createDoc, createTeamspace, deleteDoc, deleteTeamspace, docsWsHandlers, editComment, getDocs, loadComments, loadDocs, patchDocMeta, recentIds, recordRecent, reloadDocsIfLoaded, removeComment, renameTeamspace, resetDocs, subscribeDocs, toggleStar} from './docs_store';
import type {Doc, DocComment, DocMeta, Teamspace} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listTeamDocs: jest.fn(),
    createTeamspace: jest.fn(),
    patchTeamspace: jest.fn(),
    deleteTeamspace: jest.fn(),
    createDoc: jest.fn(),
    patchDoc: jest.fn(),
    deleteDoc: jest.fn(),
    starDoc: jest.fn(),
    unstarDoc: jest.fn(),
    listDocComments: jest.fn(),
    createDocComment: jest.fn(),
    patchDocComment: jest.fn(),
    deleteDocComment: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ev = (n: string) => `custom_com.stickypigeon.workbench_${n}`;
const ts = (id: string, over: Partial<Teamspace> = {}): Teamspace => ({id, team_id: 't', name: id, description: '', created_by: 'u', create_at: 1, update_at: 1, ...over});
const meta = (id: string, over: Partial<DocMeta> = {}): DocMeta => ({id, teamspace_id: 'ts1', team_id: 't', parent_id: '', title: id, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const cm = (id: string, docId = 'd1', over: Partial<DocComment> = {}): DocComment => ({id, doc_id: docId, user_id: 'u', message: id, create_at: 1, update_at: 1, ...over});

const deferred = <T >() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return {promise, resolve};
};

async function loaded() {
    mocked.listTeamDocs.mockResolvedValue({teamspaces: [ts('ts1')], docs: [meta('d1'), meta('d2', {parent_id: 'd1'})], starred: ['d1']});
    await loadDocs('t');
}

const send = (name: string, data: unknown) => docsWsHandlers[ev(name)]({data});

beforeEach(() => {
    jest.resetAllMocks();
    resetDocs();
    localStorage.clear();
});

describe('loadDocs', () => {
    test('stores the navigator for the team', async () => {
        await loaded();
        const s = getDocs();
        expect(s).toMatchObject({teamId: 't', loaded: true, loading: false});
        expect(Object.keys(s.teamspaces)).toEqual(['ts1']);
        expect(Object.keys(s.docs)).toEqual(['d1', 'd2']);
        expect([...s.starred]).toEqual(['d1']);
    });

    test('loading is true while in flight', async () => {
        const d = deferred<NavData>();
        mocked.listTeamDocs.mockReturnValue(d.promise);
        const p = loadDocs('t');
        expect(getDocs().loading).toBe(true);
        d.resolve({teamspaces: [], docs: [], starred: []});
        await p;
        expect(getDocs().loading).toBe(false);
    });

    test('a response for a team that was superseded is dropped', async () => {
        const first = deferred<NavData>();
        mocked.listTeamDocs.mockReturnValueOnce(first.promise).mockResolvedValueOnce({teamspaces: [ts('b1', {team_id: 'u'})], docs: [], starred: []});
        const a = loadDocs('t');
        await loadDocs('u');
        first.resolve({teamspaces: [ts('a1')], docs: [], starred: []});
        await a;
        expect(getDocs().teamId).toBe('u');
        expect(Object.keys(getDocs().teamspaces)).toEqual(['b1']);
    });

    test('switching team clears the previous team data at once', async () => {
        await loaded();
        mocked.listTeamDocs.mockReturnValue(new Promise(() => {}));
        loadDocs('u');
        expect(getDocs()).toMatchObject({teamId: 'u', loaded: false, loading: true, docs: {}, teamspaces: {}});
    });

    test('a failure records the error and keeps what was loaded', async () => {
        await loaded();
        mocked.listTeamDocs.mockRejectedValue(new Error('down'));
        await loadDocs('t');
        expect(getDocs()).toMatchObject({error: 'down', loading: false, loaded: true});
        expect(Object.keys(getDocs().docs)).toHaveLength(2);
    });

    test('missing arrays from an old server are treated as empty', async () => {
        mocked.listTeamDocs.mockResolvedValue({} as never);
        await loadDocs('t');
        expect(getDocs()).toMatchObject({loaded: true, docs: {}});
    });
});

describe('reconnect', () => {
    test('reloads only when something is loaded', async () => {
        expect(reloadDocsIfLoaded()).toBeUndefined();
        expect(mocked.listTeamDocs).not.toHaveBeenCalled();
        await loaded();
        mocked.listTeamDocs.mockClear();
        await reloadDocsIfLoaded();
        expect(mocked.listTeamDocs).toHaveBeenCalledWith('t');
    });
});

describe('teamspaces', () => {
    test('create, rename and delete update the state', async () => {
        await loaded();
        mocked.createTeamspace.mockResolvedValue(ts('ts2'));
        await expect(createTeamspace('t', {name: 'ts2'})).resolves.toMatchObject({id: 'ts2'});
        expect(mocked.createTeamspace).toHaveBeenCalledWith('t', {name: 'ts2'});
        mocked.patchTeamspace.mockResolvedValue(ts('ts2', {name: 'renamed', update_at: 2}));
        await renameTeamspace('ts2', 'renamed');
        expect(mocked.patchTeamspace).toHaveBeenCalledWith('ts2', {name: 'renamed'});
        expect(getDocs().teamspaces.ts2.name).toBe('renamed');
        mocked.deleteTeamspace.mockResolvedValue(undefined);
        await deleteTeamspace('ts2');
        expect(getDocs().teamspaces.ts2).toBeUndefined();
    });

    test('a 409 leaves the state unchanged and rethrows', async () => {
        await loaded();
        const before = getDocs();
        const conflict = new client.ApiError('has docs', 409);
        mocked.deleteTeamspace.mockRejectedValue(conflict);
        await expect(deleteTeamspace('ts1')).rejects.toBe(conflict);
        mocked.patchTeamspace.mockRejectedValue(new client.ApiError('exists', 409));
        await expect(renameTeamspace('ts1', 'x')).rejects.toMatchObject({status: 409});
        mocked.createTeamspace.mockRejectedValue(new client.ApiError('exists', 409));
        await expect(createTeamspace('t', {name: 'ts1'})).rejects.toMatchObject({status: 409});
        expect(getDocs()).toBe(before);
    });
});

describe('docs', () => {
    test('createDoc returns the doc and stores only its meta', async () => {
        await loaded();
        const doc: Doc = {...meta('d3'), content: {type: 'doc'}};
        mocked.createDoc.mockResolvedValue(doc);
        await expect(createDoc('ts1', {title: 'd3'})).resolves.toBe(doc);
        expect(mocked.createDoc).toHaveBeenCalledWith('ts1', {title: 'd3'});
        expect(getDocs().docs.d3).toEqual(meta('d3'));
        expect('content' in getDocs().docs.d3).toBe(false);
    });

    test('patchDocMeta sends only the given fields and applies the returned meta', async () => {
        await loaded();
        mocked.patchDoc.mockResolvedValue({...meta('d2', {parent_id: '', sort_order: 5, update_at: 5}), content: null});
        await patchDocMeta('d2', {parent_id: '', sort_order: 5});
        expect(mocked.patchDoc).toHaveBeenCalledWith('d2', {parent_id: '', sort_order: 5});
        expect(getDocs().docs.d2).toMatchObject({parent_id: '', sort_order: 5});
    });

    test('deleteDoc drops every deleted id with its stars and comments', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValue([cm('c1', 'd1'), cm('c2', 'd2')]);
        await loadComments('d1');
        await loadComments('d2');
        mocked.deleteDoc.mockResolvedValue({deleted_ids: ['d1', 'd2']});
        await deleteDoc('d1');
        const s = getDocs();
        expect(s.docs).toEqual({});
        expect(s.starred.size).toBe(0);
        expect(s.comments).toEqual({});
    });

    test('a failed delete changes nothing', async () => {
        await loaded();
        const before = getDocs();
        mocked.deleteDoc.mockRejectedValue(new Error('no'));
        await expect(deleteDoc('d1')).rejects.toThrow('no');
        expect(getDocs()).toBe(before);
    });
});

describe('applyDocSaved ordering', () => {
    test('a lower version is ignored, equal version needs a newer-or-equal update_at', async () => {
        await loaded();
        applyDocSaved(meta('d1', {version: 3, title: 'v3', update_at: 10}));
        applyDocSaved(meta('d1', {version: 2, title: 'v2', update_at: 99}));
        expect(getDocs().docs.d1.title).toBe('v3');
        applyDocSaved(meta('d1', {version: 3, title: 'older', update_at: 9}));
        expect(getDocs().docs.d1.title).toBe('v3');
        applyDocSaved(meta('d1', {version: 3, title: 'moved', parent_id: 'x', update_at: 11}));
        expect(getDocs().docs.d1).toMatchObject({title: 'moved', parent_id: 'x'});
        applyDocSaved(meta('d1', {version: 4, title: 'v4', update_at: 1}));
        expect(getDocs().docs.d1.title).toBe('v4');
    });

    test('an unknown doc is added', async () => {
        await loaded();
        applyDocSaved(meta('new'));
        expect(getDocs().docs.new).toBeTruthy();
    });
});

describe('stars', () => {
    test('toggle is optimistic and calls star or unstar', async () => {
        await loaded();
        const d = deferred<void>();
        mocked.starDoc.mockReturnValue(d.promise);
        const p = toggleStar('d2');
        expect(getDocs().starred.has('d2')).toBe(true);
        d.resolve();
        await p;
        expect(mocked.starDoc).toHaveBeenCalledWith('d2');
        mocked.unstarDoc.mockResolvedValue(undefined);
        await toggleStar('d1');
        expect(mocked.unstarDoc).toHaveBeenCalledWith('d1');
        expect([...getDocs().starred]).toEqual(['d2']);
    });

    test('a failure rolls back that doc and records the error', async () => {
        await loaded();
        mocked.starDoc.mockRejectedValue(new Error('nope'));
        mocked.unstarDoc.mockRejectedValue(new Error('nope2'));
        await toggleStar('d2');
        expect(getDocs().starred.has('d2')).toBe(false);
        expect(getDocs().error).toBe('nope');
        await toggleStar('d1');
        expect(getDocs().starred.has('d1')).toBe(true);
        expect(getDocs().error).toBe('nope2');
    });
});

describe('comments', () => {
    test('load, add, edit and remove', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValue([cm('c2', 'd1', {create_at: 2}), cm('c1')]);
        await loadComments('d1');
        expect(getDocs().comments.d1.map((c) => c.id)).toEqual(['c1', 'c2']);
        mocked.createDocComment.mockResolvedValue(cm('c3', 'd1', {create_at: 3}));
        await addComment('d1', 'hi');
        expect(mocked.createDocComment).toHaveBeenCalledWith('d1', 'hi');
        expect(getDocs().comments.d1.map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
        mocked.patchDocComment.mockResolvedValue(cm('c3', 'd1', {create_at: 3, message: 'edited', update_at: 4}));
        await editComment('d1', 'c3', 'edited');
        expect(mocked.patchDocComment).toHaveBeenCalledWith('c3', 'edited');
        expect(getDocs().comments.d1[2].message).toBe('edited');
        mocked.deleteDocComment.mockResolvedValue(undefined);
        await removeComment('d1', 'c1');
        expect(getDocs().comments.d1.map((c) => c.id)).toEqual(['c2', 'c3']);
    });

    test('adding the same comment twice (ws echo) does not duplicate it', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValue([]);
        await loadComments('d1');
        mocked.createDocComment.mockResolvedValue(cm('c1'));
        await addComment('d1', 'x');
        send('doc_comment_created', {comment: cm('c1')});
        expect(getDocs().comments.d1).toHaveLength(1);
    });
});

describe('comment merge on load', () => {
    const ids = (docId: string) => (getDocs().comments[docId] ?? []).map((c) => c.id);

    test('union by id, the newer update_at wins, and comments deleted meanwhile stay deleted', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1'), cm('c2', 'd1', {create_at: 2}), cm('c3', 'd1', {create_at: 3})]);
        await loadComments('d1');
        const late = deferred<DocComment[]>();
        mocked.listDocComments.mockReturnValueOnce(late.promise);
        const p = loadComments('d1');
        send('doc_comment_created', {comment: cm('c4', 'd1', {create_at: 4})});
        send('doc_comment_updated', {comment: cm('c1', 'd1', {message: 'new', update_at: 5})});
        send('doc_comment_deleted', {doc_id: 'd1', comment_id: 'c3'});
        late.resolve([cm('c1', 'd1', {message: 'old', update_at: 1}), cm('c2', 'd1', {create_at: 2}), cm('c3', 'd1', {create_at: 3})]);
        await p;
        expect(ids('d1')).toEqual(['c1', 'c2', 'c4']);
        expect(getDocs().comments.d1[0].message).toBe('new');
    });

    test('an event for a doc whose comments were never loaded stores nothing, but is merged by a running first load', async () => {
        await loaded();
        send('doc_comment_created', {comment: cm('c9', 'd1')});
        expect(getDocs().comments.d1).toBeUndefined();
        const d = deferred<DocComment[]>();
        mocked.listDocComments.mockReturnValueOnce(d.promise);
        const p = loadComments('d1');
        send('doc_comment_created', {comment: cm('c2', 'd1', {create_at: 2})});
        expect(getDocs().comments.d1).toBeUndefined();
        d.resolve([cm('c1')]);
        await p;
        expect(ids('d1')).toEqual(['c1', 'c2']);
    });

    test('a newer load of the same doc supersedes an older response', async () => {
        await loaded();
        const first = deferred<DocComment[]>();
        mocked.listDocComments.mockReturnValueOnce(first.promise).mockResolvedValueOnce([cm('fresh')]);
        const a = loadComments('d1');
        await loadComments('d1');
        first.resolve([cm('stale')]);
        await a;
        expect(ids('d1')).toEqual(['fresh']);
    });

    test('a load that finishes after a team switch writes nothing', async () => {
        await loaded();
        const d = deferred<DocComment[]>();
        mocked.listDocComments.mockReturnValueOnce(d.promise);
        const p = loadComments('d1');
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [], docs: [], starred: []});
        await loadDocs('u');
        d.resolve([cm('c1')]);
        await p;
        expect(getDocs().comments).toEqual({});
    });
});

describe('recent docs', () => {
    test('most recent first, deduplicated and capped at 8', () => {
        for (let i = 1; i <= 10; i++) {
            recordRecent('u', 't', `d${i}`);
        }
        recordRecent('u', 't', 'd5');
        expect(recentIds('u', 't')).toEqual(['d5', 'd10', 'd9', 'd8', 'd7', 'd6', 'd4', 'd3']);
        expect(localStorage.getItem('workbench.recentDocs.u.t')).toBeTruthy();
    });

    test('scoped by user and team', () => {
        recordRecent('u', 't', 'a');
        recordRecent('u2', 't', 'b');
        recordRecent('u', 't2', 'c');
        expect(recentIds('u', 't')).toEqual(['a']);
        expect(recentIds('u2', 't')).toEqual(['b']);
        expect(recentIds('u', 't2')).toEqual(['c']);
    });

    test.each(['{bad json', '{"a":1}', '5', 'null'])('stored %j gives an empty list', (stored) => {
        localStorage.setItem('workbench.recentDocs.u.t', stored);
        expect(recentIds('u', 't')).toEqual([]);
        recordRecent('u', 't', 'x');
        expect(recentIds('u', 't')).toEqual(['x']);
    });

    test('non-string entries and duplicates in storage are filtered', () => {
        localStorage.setItem('workbench.recentDocs.u.t', JSON.stringify(['a', 5, null, 'a', '', 'b']));
        expect(recentIds('u', 't')).toEqual(['a', 'b']);
    });

    test('a throwing localStorage does not crash', () => {
        const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        expect(recentIds('u', 't')).toEqual([]);
        expect(() => recordRecent('u', 't', 'x')).not.toThrow();
        get.mockRestore();
        setItem.mockRestore();
    });
});

describe('websocket', () => {
    test('there is one handler per documented event', () => {
        expect(Object.keys(docsWsHandlers).sort()).toEqual(['teamspace_created', 'teamspace_updated', 'teamspace_deleted', 'doc_created', 'doc_updated', 'doc_deleted', 'doc_comment_created', 'doc_comment_updated', 'doc_comment_deleted'].map(ev).sort());
    });

    test('teamspace events upsert and delete, idempotently, as objects or JSON strings', async () => {
        await loaded();
        send('teamspace_created', {teamspace: ts('ts2')});
        send('teamspace_created', {teamspace: ts('ts2')});
        send('teamspace_updated', {teamspace: JSON.stringify(ts('ts2', {name: 'new', update_at: 2}))});
        send('teamspace_updated', {teamspace: ts('ts2', {name: 'old', update_at: 1})});
        expect(Object.keys(getDocs().teamspaces)).toEqual(['ts1', 'ts2']);
        expect(getDocs().teamspaces.ts2.name).toBe('new');
        send('teamspace_deleted', {teamspace_id: 'ts2'});
        send('teamspace_deleted', {teamspace_id: 'ts2'});
        expect(getDocs().teamspaces.ts2).toBeUndefined();
    });

    test('doc events apply versions in order and ignore other teams', async () => {
        await loaded();
        send('doc_created', {doc: meta('d3')});
        send('doc_created', {doc: meta('d3')});
        send('doc_updated', {doc: meta('d3', {version: 2, title: 'two', update_at: 2})});
        send('doc_updated', {doc: meta('d3', {version: 1, title: 'one', update_at: 3})});
        expect(getDocs().docs.d3.title).toBe('two');
        send('doc_created', {doc: meta('other', {team_id: 'u'})});
        send('doc_updated', {doc: {...meta('d3', {version: 3, team_id: 'u'})}});
        expect(getDocs().docs.other).toBeUndefined();
        expect(getDocs().docs.d3.version).toBe(2);
    });

    test('a pushed doc never stores content', async () => {
        await loaded();
        send('doc_updated', {doc: {...meta('d1', {version: 9}), content: {type: 'doc'}}});
        expect('content' in getDocs().docs.d1).toBe(false);
    });

    test('doc_deleted removes all ids with their stars and comments, and is idempotent', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValue([cm('c1', 'd1')]);
        await loadComments('d1');
        send('doc_deleted', {teamspace_id: 'ts1', ids: ['d1', 'd2', 'unknown']});
        const after = getDocs();
        expect(after.docs).toEqual({});
        expect(after.starred.size).toBe(0);
        expect(after.comments).toEqual({});
        send('doc_deleted', {teamspace_id: 'ts1', ids: ['d1', 'd2']});
        expect(getDocs()).toBe(after);
    });

    test('doc_deleted for another team does not touch the store', async () => {
        await loaded();
        const before = getDocs();
        send('doc_deleted', {teamspace_id: 'other', ids: ['x', 'y']});
        expect(getDocs()).toBe(before);
    });

    test('comment events apply to docs with loaded comments only, idempotently', async () => {
        await loaded();
        send('doc_comment_created', {comment: cm('c1', 'd1')});
        expect(getDocs().comments.d1).toBeUndefined();
        mocked.listDocComments.mockResolvedValue([]);
        await loadComments('d1');
        send('doc_comment_created', {comment: cm('c1', 'd1')});
        send('doc_comment_created', {comment: cm('c1', 'd1')});
        send('doc_comment_updated', {comment: JSON.stringify(cm('c1', 'd1', {message: 'edit', update_at: 2}))});
        send('doc_comment_updated', {comment: cm('c1', 'd1', {message: 'older', update_at: 1})});
        expect(getDocs().comments.d1).toHaveLength(1);
        expect(getDocs().comments.d1[0].message).toBe('edit');
        send('doc_comment_deleted', {doc_id: 'd1', comment_id: 'c1'});
        send('doc_comment_deleted', {doc_id: 'd1', comment_id: 'c1'});
        expect(getDocs().comments.d1).toEqual([]);
    });

    test('comments of an unknown (other team) doc are ignored', async () => {
        await loaded();
        const before = getDocs();
        send('doc_comment_created', {comment: cm('c9', 'foreign')});
        send('doc_comment_deleted', {doc_id: 'foreign', comment_id: 'c9'});
        expect(getDocs()).toBe(before);
    });

    test('nothing applies before the navigator is loaded', () => {
        const before = getDocs();
        send('teamspace_created', {teamspace: ts('a')});
        send('doc_created', {doc: meta('a')});
        send('doc_deleted', {ids: ['a']});
        send('doc_comment_created', {comment: cm('c')});
        expect(getDocs()).toBe(before);
    });

    test('malformed payloads are ignored and ids are never JSON-decoded', async () => {
        await loaded();
        const before = getDocs();
        for (const name of Object.keys(docsWsHandlers)) {
            docsWsHandlers[name]({});
            docsWsHandlers[name]({data: 'nope'});
            docsWsHandlers[name]({data: {}});
            docsWsHandlers[name]({data: {teamspace: null, doc: '{bad', comment: {}, ids: 'x', teamspace_id: 5, doc_id: {}, comment_id: 1}});
        }
        send('teamspace_created', {teamspace: {name: 'no id', team_id: 't'}});
        expect(getDocs()).toBe(before);
    });

    test('subscribers are notified once per effective event and not for no-ops', async () => {
        await loaded();
        const fn = jest.fn();
        const off = subscribeDocs(fn);
        send('doc_created', {doc: meta('d9')});
        send('doc_created', {doc: meta('d9')}); // a duplicate event (equal version and update_at) is a no-op
        send('doc_deleted', {ids: ['nope']});
        off();
        expect(fn).toHaveBeenCalledTimes(1);
    });
});

type NavData = Awaited<ReturnType<typeof client.listTeamDocs>>;
