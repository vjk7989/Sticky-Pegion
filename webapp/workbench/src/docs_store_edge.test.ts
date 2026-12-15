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

type NavData = Awaited<ReturnType<typeof client.listTeamDocs>>;

const ev = (n: string) => `custom_com.stickypigeon.workbench_${n}`;
const ts = (id: string, over: Partial<Teamspace> = {}): Teamspace => ({id, team_id: 't', name: id, description: '', created_by: 'u', create_at: 1, update_at: 1, ...over});
const meta = (id: string, over: Partial<DocMeta> = {}): DocMeta => ({id, teamspace_id: 'ts1', team_id: 't', parent_id: '', title: id, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const doc = (id: string, over: Partial<Doc> = {}): Doc => ({...meta(id), content: {type: 'doc'}, ...over});
const cm = (id: string, docId = 'd1', over: Partial<DocComment> = {}): DocComment => ({id, doc_id: docId, user_id: 'u', message: id, create_at: 1, update_at: 1, ...over});

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void};
function deferred<T>(): Deferred<T> {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const send = (name: string, data: unknown) => docsWsHandlers[ev(name)]({data});
const commentIds = (docId: string) => (getDocs().comments[docId] ?? []).map((c) => c.id);

async function loaded(nav: Partial<NavData> = {}) {
    mocked.listTeamDocs.mockResolvedValueOnce({teamspaces: [ts('ts1')], docs: [meta('d1'), meta('d2', {parent_id: 'd1'})], starred: ['d1'], ...nav});
    await loadDocs('t');
}

function counter() {
    const fn = jest.fn();
    const off = subscribeDocs(fn);
    return {fn, off};
}

beforeEach(() => {
    jest.resetAllMocks();
    jest.restoreAllMocks();
    resetDocs();
    localStorage.clear();
});

describe('loading edges', () => {
    test('resetDocs while a load is in flight drops its response', async () => {
        const d = deferred<NavData>();
        mocked.listTeamDocs.mockReturnValueOnce(d.promise);
        const p = loadDocs('t');
        resetDocs();
        d.resolve({teamspaces: [ts('ts1')], docs: [meta('d1')], starred: []});
        await p;
        expect(getDocs()).toMatchObject({teamId: '', loaded: false, docs: {}});
    });

    test('a superseded load that fails does not set an error on the newer state', async () => {
        const first = deferred<NavData>();
        mocked.listTeamDocs.mockReturnValueOnce(first.promise).mockResolvedValueOnce({teamspaces: [], docs: [meta('x', {team_id: 'u'})], starred: []});
        const a = loadDocs('t');
        await loadDocs('u');
        first.reject(new Error('late boom'));
        await a;
        expect(getDocs().error).toBeUndefined();
        expect(getDocs().teamId).toBe('u');
        expect(Object.keys(getDocs().docs)).toEqual(['x']);
    });

    test('reloading the same team keeps the data visible and clears the old error', async () => {
        await loaded();
        mocked.listTeamDocs.mockRejectedValueOnce(new Error('down'));
        await loadDocs('t');
        expect(getDocs().error).toBe('down');
        const d = deferred<NavData>();
        mocked.listTeamDocs.mockReturnValueOnce(d.promise);
        const p = loadDocs('t');
        expect(getDocs()).toMatchObject({loading: true, loaded: true, error: undefined});
        expect(Object.keys(getDocs().docs)).toEqual(['d1', 'd2']);
        d.resolve({teamspaces: [], docs: [], starred: []});
        await p;
    });

    test('a failed reload keeps the data and loaded flag; a non-Error rejection uses the fallback text', async () => {
        await loaded();
        mocked.listTeamDocs.mockRejectedValueOnce('string reason');
        await loadDocs('t');
        expect(getDocs()).toMatchObject({loaded: true, loading: false, error: 'Could not load documents.'});
        expect(Object.keys(getDocs().docs)).toEqual(['d1', 'd2']);
        expect(getDocs().starred.has('d1')).toBe(true);
    });

    test('reloadDocsIfLoaded is a no-op before any load, during the first load and after a failed first load', async () => {
        expect(reloadDocsIfLoaded()).toBeUndefined();
        const d = deferred<NavData>();
        mocked.listTeamDocs.mockReturnValueOnce(d.promise);
        const p = loadDocs('t');
        expect(reloadDocsIfLoaded()).toBeUndefined();
        d.reject(new Error('x'));
        await p;
        expect(reloadDocsIfLoaded()).toBeUndefined();
        expect(mocked.listTeamDocs).toHaveBeenCalledTimes(1);
    });

    test('reloadDocsIfLoaded reloads the loaded team', async () => {
        await loaded();
        mocked.listTeamDocs.mockResolvedValueOnce({teamspaces: [], docs: [], starred: []});
        await reloadDocsIfLoaded();
        expect(mocked.listTeamDocs).toHaveBeenLastCalledWith('t');
        expect(getDocs().docs).toEqual({});
    });

    test('a navigator of 5000 docs loads with two notifications', async () => {
        const docs = Array.from({length: 5000}, (_, i) => meta(`d${i}`));
        mocked.listTeamDocs.mockResolvedValueOnce({teamspaces: [ts('ts1')], docs, starred: ['d0', 'd4999']});
        const {fn, off} = counter();
        await loadDocs('t');
        off();
        expect(Object.keys(getDocs().docs)).toHaveLength(5000);
        expect(getDocs().docs.d4999.id).toBe('d4999');
        expect(getDocs().starred.size).toBe(2);
        expect(fn).toHaveBeenCalledTimes(2); // loading, then loaded
    });
});

describe('teamspace errors', () => {
    test('rename 409 rethrows and leaves the state untouched without notifying', async () => {
        await loaded();
        const before = getDocs();
        mocked.patchTeamspace.mockRejectedValueOnce(Object.assign(new Error('name taken'), {status: 409}));
        const {fn, off} = counter();
        await expect(renameTeamspace('ts1', 'dup')).rejects.toThrow('name taken');
        off();
        expect(getDocs()).toBe(before);
        expect(fn).not.toHaveBeenCalled();
    });

    test('a failed delete (409, not empty) keeps the teamspace', async () => {
        await loaded();
        const before = getDocs();
        mocked.deleteTeamspace.mockRejectedValueOnce(Object.assign(new Error('not empty'), {status: 409}));
        await expect(deleteTeamspace('ts1')).rejects.toThrow('not empty');
        expect(getDocs()).toBe(before);
    });

    test('deleting a teamspace the store does not have succeeds without a notification', async () => {
        await loaded();
        mocked.deleteTeamspace.mockResolvedValueOnce(undefined as never);
        const {fn, off} = counter();
        await deleteTeamspace('ghost');
        off();
        expect(fn).not.toHaveBeenCalled();
    });

    test('a create response older than the ws-applied teamspace does not overwrite it', async () => {
        await loaded();
        const d = deferred<Teamspace>();
        mocked.createTeamspace.mockReturnValueOnce(d.promise);
        const p = createTeamspace('t', {name: 'n'});
        send('teamspace_updated', {teamspace: ts('ts9', {name: 'newer', update_at: 5})});
        d.resolve(ts('ts9', {name: 'created', update_at: 1}));
        await expect(p).resolves.toMatchObject({name: 'created'});
        expect(getDocs().teamspaces.ts9.name).toBe('newer');
    });
});

describe('doc edges', () => {
    test('createDoc returns the full doc but stores only the meta', async () => {
        await loaded();
        mocked.createDoc.mockResolvedValueOnce(doc('d3', {content: {big: 'x'.repeat(1000)}}));
        const res = await createDoc('ts1', {title: 'd3', content: {type: 'doc'}});
        expect(res.content).toBeDefined();
        expect('content' in getDocs().docs.d3).toBe(false);
    });

    test('patchDocMeta forwards falsy fields exactly as given', async () => {
        await loaded();
        mocked.patchDoc.mockResolvedValueOnce(doc('d2', {parent_id: '', sort_order: 0, version: 1, update_at: 2}));
        await patchDocMeta('d2', {parent_id: '', sort_order: 0});
        expect(mocked.patchDoc).toHaveBeenCalledWith('d2', {parent_id: '', sort_order: 0});
        expect(getDocs().docs.d2.parent_id).toBe('');
    });

    test('deleteDoc with a response missing deleted_ids drops just that id', async () => {
        await loaded();
        mocked.deleteDoc.mockResolvedValueOnce(undefined as never);
        await deleteDoc('d1');
        expect(Object.keys(getDocs().docs)).toEqual(['d2']);
        expect(getDocs().starred.size).toBe(0);
    });

    test('deleteDoc of an unknown, unstarred doc does not notify', async () => {
        await loaded();
        mocked.deleteDoc.mockResolvedValueOnce({deleted_ids: ['zz']});
        const {fn, off} = counter();
        await deleteDoc('zz');
        off();
        expect(fn).not.toHaveBeenCalled();
    });

    test('applyDocSaved at an equal version and equal update_at applies; older update_at does not', async () => {
        await loaded();
        applyDocSaved(meta('d1', {title: 'same', update_at: 1}));
        expect(getDocs().docs.d1.title).toBe('same');
        applyDocSaved(meta('d1', {title: 'newer', update_at: 3}));
        applyDocSaved(meta('d1', {title: 'older', update_at: 2}));
        expect(getDocs().docs.d1.title).toBe('newer');
    });
});

describe('concurrent star toggles', () => {
    test('same doc twice in flight, first succeeds and second fails: ends starred like the server', async () => {
        await loaded();
        const star = deferred<void>();
        const unstar = deferred<void>();
        mocked.starDoc.mockReturnValueOnce(star.promise);
        mocked.unstarDoc.mockReturnValueOnce(unstar.promise);
        const p1 = toggleStar('d2');
        expect(getDocs().starred.has('d2')).toBe(true);
        const p2 = toggleStar('d2');
        expect(getDocs().starred.has('d2')).toBe(false);
        expect(mocked.unstarDoc).toHaveBeenCalledWith('d2');
        star.resolve();
        await p1;
        unstar.reject(new Error('boom'));
        await p2;
        expect(getDocs().starred.has('d2')).toBe(true); // server: star ok, unstar failed => starred
        expect(getDocs().error).toBe('boom');
    });

    test('same doc twice in flight, first fails and second succeeds: ends unstarred like the server', async () => {
        await loaded();
        const star = deferred<void>();
        mocked.starDoc.mockReturnValueOnce(star.promise);
        mocked.unstarDoc.mockResolvedValueOnce(undefined);
        const p1 = toggleStar('d2');
        await toggleStar('d2');
        star.reject(new Error('boom'));
        await p1;
        expect(getDocs().starred.has('d2')).toBe(false);
    });

    test('A fails while B succeeds: only A rolls back', async () => {
        await loaded({starred: []});
        const a = deferred<void>();
        const b = deferred<void>();
        mocked.starDoc.mockImplementation((id: string) => (id === 'd1' ? a.promise : b.promise));
        const pa = toggleStar('d1');
        const pb = toggleStar('d2');
        expect([...getDocs().starred].sort()).toEqual(['d1', 'd2']);
        b.resolve();
        await pb;
        a.reject(new Error('A failed'));
        await pa;
        expect([...getDocs().starred]).toEqual(['d2']);
        expect(getDocs().error).toBe('A failed');
    });

    test('a non-Error rejection resolves (no rethrow) with the fallback text', async () => {
        await loaded();
        mocked.unstarDoc.mockRejectedValueOnce({status: 500});
        await expect(toggleStar('d1')).resolves.toBeUndefined();
        expect(getDocs().starred.has('d1')).toBe(true);
        expect(getDocs().error).toBe('Could not change the star.');
    });

    test('a successful toggle clears an earlier error; success notifies once, failure twice', async () => {
        await loaded();
        mocked.starDoc.mockRejectedValueOnce(new Error('x'));
        let c = counter();
        await toggleStar('d2');
        c.off();
        expect(c.fn).toHaveBeenCalledTimes(2);
        mocked.starDoc.mockResolvedValueOnce(undefined);
        c = counter();
        await toggleStar('d2');
        c.off();
        expect(c.fn).toHaveBeenCalledTimes(1);
        expect(getDocs().error).toBeUndefined();
    });
});

describe('websocket ordering', () => {
    test('a child created in a subtree deleted meanwhile is not inserted (tombstone)', async () => {
        await loaded();
        const d = deferred<Doc>();
        mocked.createDoc.mockReturnValueOnce(d.promise);
        const p = createDoc('ts1', {parent_id: 'd2'});
        send('doc_deleted', {teamspace_id: 'ts1', ids: ['d1', 'd2', 'child']}); // server included the child
        d.resolve(doc('child', {parent_id: 'd2'}));
        await p;
        expect(getDocs().docs.d2).toBeUndefined();
        expect(getDocs().docs.child).toBeUndefined();
    });

    test('doc_updated with a lower version after a higher applyDocSaved is ignored', async () => {
        await loaded();
        applyDocSaved(meta('d1', {version: 5, title: 'v5', update_at: 5}));
        const {fn, off} = counter();
        send('doc_updated', {doc: meta('d1', {version: 4, title: 'v4', update_at: 99})});
        off();
        expect(getDocs().docs.d1.title).toBe('v5');
        expect(fn).not.toHaveBeenCalled();
    });

    test('doc_updated moving a doc to another teamspace (same version, newer update_at) updates teamspace_id', async () => {
        await loaded();
        send('doc_updated', {doc: meta('d2', {teamspace_id: 'ts2', parent_id: '', update_at: 2})});
        expect(getDocs().docs.d2).toMatchObject({teamspace_id: 'ts2', parent_id: ''});
    });

    test('doc_created in a teamspace the store does not know is inserted (observed)', async () => {
        await loaded();
        send('doc_created', {doc: meta('d7', {teamspace_id: 'unknown-ts'})});
        expect(getDocs().docs.d7).toMatchObject({teamspace_id: 'unknown-ts'});
    });

    test('teamspace_deleted also drops that teamspace docs, their stars and comments', async () => {
        await loaded();
        send('teamspace_deleted', {teamspace_id: 'ts1'});
        expect(getDocs().teamspaces.ts1).toBeUndefined();
        expect(Object.keys(getDocs().docs)).toEqual([]);
        expect(getDocs().starred.has('d1')).toBe(false);
    });

    test('doc_deleted ignores non-string ids and collapses duplicates into one notification', async () => {
        await loaded();
        const {fn, off} = counter();
        send('doc_deleted', {ids: [1, null, {}, ['d2'], '', 'd1', 'd1']});
        off();
        expect(Object.keys(getDocs().docs)).toEqual(['d2']);
        expect(getDocs().starred.has('d1')).toBe(false);
        expect(fn).toHaveBeenCalledTimes(1);
    });

    test('doc_deleted with an empty array is a silent no-op', async () => {
        await loaded();
        const before = getDocs();
        const {fn, off} = counter();
        send('doc_deleted', {ids: []});
        off();
        expect(getDocs()).toBe(before);
        expect(fn).not.toHaveBeenCalled();
    });

    test('doc_deleted ids as a JSON string are parsed; ids as an object are ignored', async () => {
        await loaded();
        send('doc_deleted', {ids: {0: 'd1'}});
        expect(getDocs().docs.d1).toBeDefined();
        send('doc_deleted', {ids: JSON.stringify(['d1'])});
        expect(getDocs().docs.d1).toBeUndefined();
    });

    test('teamspace and comment ids are never JSON-decoded', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1')]);
        await loadComments('d1');
        const before = getDocs();
        send('teamspace_deleted', {teamspace_id: '"ts1"'});
        send('doc_comment_deleted', {doc_id: '"d1"', comment_id: 'c1'});
        send('doc_comment_deleted', {doc_id: 'd1', comment_id: '"c1"'});
        expect(getDocs()).toBe(before);
    });
});

describe('comment edges', () => {
    test('a comment event during the first loadComments is merged with the response', async () => {
        await loaded();
        const d = deferred<DocComment[]>();
        mocked.listDocComments.mockReturnValueOnce(d.promise);
        const p = loadComments('d1');
        send('doc_comment_created', {comment: cm('c2', 'd1', {create_at: 2})});
        d.resolve([cm('c1')]);
        await p;
        expect(commentIds('d1')).toEqual(['c1', 'c2']);
    });

    test('a comment event during a re-load survives the response', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1')]);
        await loadComments('d1');
        const d = deferred<DocComment[]>();
        mocked.listDocComments.mockReturnValueOnce(d.promise);
        const p = loadComments('d1');
        send('doc_comment_created', {comment: cm('c2', 'd1', {create_at: 2})});
        expect(commentIds('d1')).toEqual(['c1', 'c2']);
        d.resolve([cm('c1')]);
        await p;
        expect(commentIds('d1')).toEqual(['c1', 'c2']);
    });

    test('a comment deleted during a re-load stays deleted', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1'), cm('c2', 'd1', {create_at: 2})]);
        await loadComments('d1');
        const d = deferred<DocComment[]>();
        mocked.listDocComments.mockReturnValueOnce(d.promise);
        const p = loadComments('d1');
        send('doc_comment_deleted', {doc_id: 'd1', comment_id: 'c2'});
        d.resolve([cm('c1'), cm('c2', 'd1', {create_at: 2})]);
        await p;
        expect(commentIds('d1')).toEqual(['c1']);
    });

    test('loadComments sorts oldest first without mutating the response array', async () => {
        await loaded();
        const list = [cm('c3', 'd1', {create_at: 3}), cm('c1', 'd1', {create_at: 1}), cm('c2', 'd1', {create_at: 2})];
        mocked.listDocComments.mockResolvedValueOnce(list);
        await loadComments('d1');
        expect(commentIds('d1')).toEqual(['c1', 'c2', 'c3']);
        expect(list.map((c) => c.id)).toEqual(['c3', 'c1', 'c2']);
    });

    test('editComment failure rethrows and leaves the state unchanged', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1')]);
        await loadComments('d1');
        const before = getDocs();
        mocked.patchDocComment.mockRejectedValueOnce(new Error('forbidden'));
        await expect(editComment('d1', 'c1', 'x')).rejects.toThrow('forbidden');
        expect(getDocs()).toBe(before);
    });

    test('editComment falls back to the given docId when the response has none', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1')]);
        await loadComments('d1');
        mocked.patchDocComment.mockResolvedValueOnce(cm('c1', '', {message: 'edited', update_at: 2}));
        await editComment('d1', 'c1', 'edited');
        expect(mocked.patchDocComment).toHaveBeenCalledWith('c1', 'edited');
        expect(getDocs().comments.d1).toEqual([expect.objectContaining({id: 'c1', doc_id: 'd1', message: 'edited'})]);
        expect(getDocs().comments['']).toBeUndefined();
    });

    test('addComment before loadComments stores nothing (the doc does not look loaded)', async () => {
        await loaded();
        mocked.createDocComment.mockResolvedValueOnce(cm('c5', 'd1'));
        await addComment('d1', 'hi');
        expect(getDocs().comments.d1).toBeUndefined();
        expect(mocked.createDocComment).toHaveBeenCalledWith('d1', 'hi');
    });

    test('removeComment twice is idempotent: the second does not notify', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1')]);
        await loadComments('d1');
        mocked.deleteDocComment.mockResolvedValue(undefined);
        await removeComment('d1', 'c1');
        const {fn, off} = counter();
        await expect(removeComment('d1', 'c1')).resolves.toBeUndefined();
        off();
        expect(fn).not.toHaveBeenCalled();
        expect(getDocs().comments.d1).toEqual([]);
    });

    test('removeComment failure rethrows and keeps the comment', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1')]);
        await loadComments('d1');
        mocked.deleteDocComment.mockRejectedValueOnce(new Error('nope'));
        await expect(removeComment('d1', 'c1')).rejects.toThrow('nope');
        expect(commentIds('d1')).toEqual(['c1']);
    });

    test('equal create_at orders deterministically by id regardless of arrival, and an edit does not reorder', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([]);
        await loadComments('d1');
        send('doc_comment_created', {comment: cm('cb', 'd1', {create_at: 5})});
        send('doc_comment_created', {comment: cm('ca', 'd1', {create_at: 5})});
        send('doc_comment_created', {comment: cm('c0', 'd1', {create_at: 4})});
        expect(commentIds('d1')).toEqual(['c0', 'ca', 'cb']);
        send('doc_comment_updated', {comment: cm('ca', 'd1', {create_at: 5, update_at: 9, message: 'e'})});
        expect(commentIds('d1')).toEqual(['c0', 'ca', 'cb']);
    });

    test('a stale comment update does not notify', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1', 'd1', {update_at: 5})]);
        await loadComments('d1');
        const {fn, off} = counter();
        send('doc_comment_updated', {comment: cm('c1', 'd1', {update_at: 4, message: 'old'})});
        off();
        expect(fn).not.toHaveBeenCalled();
    });
});

describe('team switch with requests in flight', () => {
    async function switchTo(teamId: string) {
        mocked.listTeamDocs.mockResolvedValueOnce({teamspaces: [ts('u1', {team_id: teamId})], docs: [meta('x1', {team_id: teamId, teamspace_id: 'u1'})], starred: []});
        await loadDocs(teamId);
    }

    test('a toggleStar failing after a team switch does not write into the new team', async () => {
        await loaded();
        const d = deferred<void>();
        mocked.unstarDoc.mockReturnValueOnce(d.promise);
        const p = toggleStar('d1'); // d1 was starred in team t
        await switchTo('u');
        d.reject(new Error('late'));
        await p;
        expect(getDocs().teamId).toBe('u');
        expect([...getDocs().starred]).toEqual([]);
        expect(getDocs().error).toBeUndefined();
    });

    test('a toggleStar succeeding after a team switch leaves the new team untouched', async () => {
        await loaded();
        const d = deferred<void>();
        mocked.starDoc.mockReturnValueOnce(d.promise);
        const p = toggleStar('d2');
        await switchTo('u');
        const before = getDocs();
        d.resolve();
        await p;
        expect(getDocs()).toBe(before);
    });

    test('a createDoc resolving after a team switch is not inserted into the new team', async () => {
        await loaded();
        const d = deferred<Doc>();
        mocked.createDoc.mockReturnValueOnce(d.promise);
        const p = createDoc('ts1', {title: 'late'});
        await switchTo('u');
        d.resolve(doc('late', {team_id: 't'}));
        await p;
        expect(getDocs().teamId).toBe('u');
        expect(Object.keys(getDocs().docs)).toEqual(['x1']);
    });
});

describe('recent docs edges', () => {
    test('empty userId or teamId does not crash and uses separate keys', () => {
        expect(() => recordRecent('', 't', 'a')).not.toThrow();
        recordRecent('u', '', 'b');
        recordRecent('', '', 'c');
        expect(localStorage.getItem('workbench.recentDocs..t')).toBe('["a"]');
        expect(localStorage.getItem('workbench.recentDocs.u.')).toBe('["b"]');
        expect(localStorage.getItem('workbench.recentDocs..')).toBe('["c"]');
        expect(recentIds('', 't')).toEqual(['a']);
        expect(recentIds('u', '')).toEqual(['b']);
        expect(recentIds('u', 't')).toEqual([]);
    });

    test('the 9th entry evicts the oldest', () => {
        for (let i = 1; i <= 9; i++) {
            recordRecent('u', 't', `d${i}`);
        }
        expect(recentIds('u', 't')).toEqual(['d9', 'd8', 'd7', 'd6', 'd5', 'd4', 'd3', 'd2']);
    });

    test('re-recording an existing id moves it to the front without duplicating', () => {
        ['a', 'b', 'c'].forEach((id) => recordRecent('u', 't', id));
        recordRecent('u', 't', 'a');
        expect(recentIds('u', 't')).toEqual(['a', 'c', 'b']);
        recordRecent('u', 't', 'a');
        expect(recentIds('u', 't')).toEqual(['a', 'c', 'b']);
    });

    test.each([
        ['an object', '{"0":"a"}'],
        ['a number', '42'],
        ['a string', '"a"'],
        ['null', 'null'],
        ['invalid JSON', '[a, b'],
        ['an empty string', ''],
    ])('a stored value that is %s gives []', (_, raw) => {
        localStorage.setItem('workbench.recentDocs.u.t', raw);
        expect(recentIds('u', 't')).toEqual([]);
        recordRecent('u', 't', 'x');
        expect(recentIds('u', 't')).toEqual(['x']);
    });

    test('a mixed-type array keeps only unique non-empty strings, capped at 8', () => {
        localStorage.setItem('workbench.recentDocs.u.t', JSON.stringify(['a', 1, null, {}, ['b'], '', 'a', 'c', true, 'd', 'e', 'f', 'g', 'h', 'i', 'j']));
        expect(recentIds('u', 't')).toEqual(['a', 'c', 'd', 'e', 'f', 'g', 'h', 'i']);
    });

    test('a throwing getItem with a working setItem still records the new id', () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        const setItem = jest.spyOn(Storage.prototype, 'setItem');
        recordRecent('u', 't', 'x');
        expect(setItem).toHaveBeenCalledWith('workbench.recentDocs.u.t', '["x"]');
    });
});

describe('payload shapes', () => {
    const notPolluted = () => {
        const probe = {} as Record<string, unknown>;
        expect(probe.team_id).toBeUndefined();
        expect(probe.teamspace_id).toBeUndefined();
        expect(probe.polluted).toBeUndefined();
        expect(Object.getPrototypeOf(getDocs().teamspaces)).toBe(Object.prototype);
        expect(Object.getPrototypeOf(getDocs().docs)).toBe(Object.prototype);
    };

    test('a teamspace with id __proto__ is stored as an own key and removable, without pollution', async () => {
        await loaded();
        send('teamspace_created', {teamspace: ts('__proto__')});
        expect(Object.prototype.hasOwnProperty.call(getDocs().teamspaces, '__proto__')).toBe(true);
        notPolluted();
        send('teamspace_deleted', {teamspace_id: '__proto__'});
        expect(Object.keys(getDocs().teamspaces)).toEqual(['ts1']);
        notPolluted();
    });

    test('a doc with id __proto__ and a JSON payload carrying a __proto__ key do not pollute', async () => {
        await loaded();
        send('doc_created', {doc: meta('__proto__')});
        expect(Object.prototype.hasOwnProperty.call(getDocs().docs, '__proto__')).toBe(true);
        send('doc_created', {doc: '{"id":"d8","team_id":"t","teamspace_id":"ts1","version":1,"update_at":1,"__proto__":{"polluted":true}}'});
        send('teamspace_created', {teamspace: '{"id":"ts8","team_id":"t","update_at":1,"__proto__":{"polluted":true}}'});
        expect(getDocs().docs.d8).toBeDefined();
        expect(getDocs().teamspaces.ts8).toBeDefined();
        notPolluted();
        send('doc_deleted', {ids: ['__proto__']});
        expect(Object.prototype.hasOwnProperty.call(getDocs().docs, '__proto__')).toBe(false);
        notPolluted();
    });

    test('doc_deleted with inherited-key ids that are not stored is a silent no-op', async () => {
        await loaded();
        const before = getDocs();
        const {fn, off} = counter();
        send('doc_deleted', {ids: ['__proto__', 'constructor', 'toString', 'hasOwnProperty']});
        off();
        expect(getDocs()).toBe(before);
        expect(fn).not.toHaveBeenCalled();
    });

    test.each(['constructor', '__proto__', 'hasOwnProperty', 'toString'])('comment events with doc_id %s neither throw nor change the state', async (key) => {
        await loaded();
        const before = getDocs();
        expect(() => send('doc_comment_created', {comment: cm('c1', key)})).not.toThrow();
        expect(() => send('doc_comment_updated', {comment: cm('c1', key, {update_at: 2})})).not.toThrow();
        expect(() => send('doc_comment_deleted', {doc_id: key, comment_id: 'c1'})).not.toThrow();
        expect(getDocs()).toBe(before);
        notPolluted();
    });

    test('a JSON-string payload with surrounding whitespace applies', async () => {
        await loaded();
        send('doc_created', {doc: `  \n\t${JSON.stringify(meta('d5'))}\r\n  `});
        send('teamspace_created', {teamspace: ` ${JSON.stringify(ts('ts5'))} `});
        expect(getDocs().docs.d5).toBeDefined();
        expect(getDocs().teamspaces.ts5).toBeDefined();
    });

    test('a JSON-string payload with a BOM is parsed after the BOM is stripped', async () => {
        const BOM = String.fromCharCode(0xfeff);
        await loaded();
        expect(() => send('doc_created', {doc: `${BOM}${JSON.stringify(meta('d6'))}`})).not.toThrow();
        expect(getDocs().docs.d6).toBeDefined();
        expect(() => send('doc_deleted', {ids: `${BOM}${JSON.stringify(['d1'])}`})).not.toThrow();
        expect(getDocs().docs.d1).toBeUndefined();
    });

    test('a missing message, null data or a doc without team_id are ignored', async () => {
        await loaded();
        const before = getDocs();
        for (const handler of Object.values(docsWsHandlers)) {
            expect(() => handler(undefined as unknown as {data?: unknown})).not.toThrow();
            expect(() => handler({data: null})).not.toThrow();
            expect(() => handler({data: 7})).not.toThrow();
        }
        const {team_id: omitted, ...noTeam} = meta('d9'); // eslint-disable-line @typescript-eslint/no-unused-vars
        send('doc_created', {doc: noTeam});
        send('doc_created', {doc: meta('', {})});
        expect(getDocs()).toBe(before);
    });
});

describe('notifications', () => {
    test('deleteDoc with 50 subtree ids notifies exactly once and drops their stars and comments', async () => {
        const kids = Array.from({length: 50}, (_, i) => `k${i}`);
        await loaded({docs: [meta('root'), ...kids.map((k) => meta(k, {parent_id: 'root'}))], starred: ['k0', 'k49']});
        mocked.listDocComments.mockResolvedValueOnce([cm('c1', 'k10')]);
        await loadComments('k10');
        mocked.deleteDoc.mockResolvedValueOnce({deleted_ids: kids});
        const {fn, off} = counter();
        await deleteDoc('root');
        off();
        expect(fn).toHaveBeenCalledTimes(1);
        expect(getDocs().docs).toEqual({});
        expect(getDocs().starred.size).toBe(0);
        expect(getDocs().comments).toEqual({});
    });

    test('ws doc_deleted with 50 ids notifies exactly once', async () => {
        const kids = Array.from({length: 50}, (_, i) => `k${i}`);
        await loaded({docs: kids.map((k) => meta(k))});
        const {fn, off} = counter();
        send('doc_deleted', {ids: kids});
        off();
        expect(fn).toHaveBeenCalledTimes(1);
        expect(getDocs().docs).toEqual({});
    });

    test('no-op events do not notify', async () => {
        await loaded();
        mocked.listDocComments.mockResolvedValueOnce([cm('c1')]);
        await loadComments('d1');
        const {fn, off} = counter();
        send('teamspace_deleted', {teamspace_id: 'ghost'});
        send('teamspace_updated', {teamspace: ts('ts1', {update_at: 0})});
        send('teamspace_created', {teamspace: ts('other', {team_id: 'u'})});
        send('doc_updated', {doc: meta('d1', {version: 0})});
        send('doc_comment_deleted', {doc_id: 'd1', comment_id: 'ghost'});
        send('doc_comment_created', {comment: cm('c2', 'd2')}); // d2 comments not loaded
        off();
        expect(fn).not.toHaveBeenCalled();
    });
});
