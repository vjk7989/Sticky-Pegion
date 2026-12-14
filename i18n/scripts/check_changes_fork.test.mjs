// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Outside a translation run, a branch may change the non-English catalogs, as
// the branding scripts do; only i18n/baseline.json stays reserved for a run.
// These tests hold check_changes.mjs to that, and check that a translation run
// and the en.json description check are held to what they were before.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, before, describe, test} from 'node:test';

import {finishRun, json, makeRepo, seed} from './lib/fixture.mjs';

const RU = 'webapp/channels/src/i18n/ru.json';
const DE = 'webapp/channels/src/i18n/de.json';
const EN = 'webapp/channels/src/i18n/en.json';
const SERVER_RU = 'server/i18n/ru.json';
const SERVER_DE = 'server/i18n/de.json';
const SERVER_EN = 'server/i18n/en.json';
const BASELINE = 'i18n/baseline.json';
const ONLY_EN = /outside a translation run, so only en\.json is checked/;
const OUTSIDE = /changed outside a translation run/;

const errorLines = (r) => r.stderr.split(/\r?\n/).filter((l) => l.startsWith('error:'));

describe('check_changes.mjs: catalogs editable outside a translation run', () => {
    let repo;
    let base;
    let workdir;

    // Runs the check with the working tree changed as edits says, then puts
    // every file back. An edit is a function of the file's text (null when it
    // does not exist) returning its new text, or null to delete it.
    const withEdits = (edits, env = {}) => {
        const originals = {};
        for (const [rel, fn] of Object.entries(edits)) {
            const file = path.join(repo.root, rel);
            originals[rel] = fs.existsSync(file) ? repo.read(rel) : null;
            const next = fn(originals[rel]);
            if (next === null) {
                fs.rmSync(file, {force: true});
            } else {
                repo.write(rel, next);
            }
        }
        try {
            return repo.runWith(env, 'check_changes.mjs', '--base', base);
        } finally {
            for (const [rel, text] of Object.entries(originals)) {
                if (text === null) {
                    fs.rmSync(path.join(repo.root, rel), {force: true});
                } else {
                    repo.write(rel, text);
                }
            }
        }
    };
    const jsonEdit = (fn) => (text) => {
        const body = JSON.parse(text);
        fn(body);
        return json(body);
    };
    const ruTitle = jsonEdit((b) => {
        b['app.title'] = 'Параметры канала';
    });
    const moveBaseline = jsonEdit((b) => {
        b.webapp.de = base;
    });
    const undescribedKey = jsonEdit((b) => {
        b['app.added'] = {defaultMessage: 'Export', description: ''};
    });

    // Commits on a throwaway branch off master, checks, then drops the branch.
    const committed = (branch, change, env = {}) => {
        repo.git('checkout', '-q', '-b', branch, 'master');
        try {
            change();
            repo.commit(branch);
            return repo.runWith(env, 'check_changes.mjs', '--base', base);
        } finally {
            repo.git('checkout', '-q', '-f', 'master');
            repo.git('branch', '-q', '-D', branch);
        }
    };

    before(() => {
        repo = makeRepo();

        // Keep the fixture's files byte for byte across checkouts on Windows,
        // where core.autocrlf would otherwise rewrite them and make the working
        // tree's baseline differ from the commit's.
        repo.git('config', 'core.autocrlf', 'false');
        base = seed(repo).C;
        workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-run-'));
        finishRun(repo, base, workdir);
        repo.git('checkout', '-q', 'master');
    });
    after(() => {
        fs.rmSync(repo.root, {recursive: true, force: true});
        fs.rmSync(workdir, {recursive: true, force: true});
    });

    describe('on master, outside a translation run', () => {
        test('passes a changed translation in either surface, and says only en.json is checked', () => {
            const w = withEdits({[RU]: ruTitle});
            assert.equal(w.status, 0, w.stdout + w.stderr);
            assert.deepEqual(errorLines(w), []);
            assert.match(w.stdout, /\n1 catalog entries changed since [0-9a-f]+, outside a translation run, so only en\.json is checked: 0 error\(s\), 0 warning\(s\)/);

            const s = withEdits({[SERVER_RU]: jsonEdit((b) => {
                b.find((e) => e.id === 'api.error').translation = 'Сбой';
            })});
            assert.equal(s.status, 0, s.stdout + s.stderr);
            assert.match(s.stdout, ONLY_EN);
        });

        test('passes a translation a translation run would reject', () => {
            // Placeholders the English does not have: a rule error in a run.
            const r = withEdits({[RU]: jsonEdit((b) => {
                b['app.title'] = 'Настройки {count, plural, one {канала} other {каналов}}';
            })});
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.doesNotMatch(r.stderr, /app\.title/);
        });

        test('passes deleting a whole locale catalog, in both surfaces at once', () => {
            const r = withEdits({[DE]: () => null, [SERVER_DE]: () => null});
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.doesNotMatch(r.stderr, /removed; removing a locale/);
            assert.match(r.stdout, ONLY_EN);
        });

        test('passes adding a brand-new locale, untracked or staged, in either surface', () => {
            const untracked = withEdits({
                'webapp/channels/src/i18n/fr.json': () => json({'app.title': 'Paramètres du canal'}),
                'server/i18n/fr.json': () => json([{id: 'api.error', translation: 'Échec'}]),
            });
            assert.equal(untracked.status, 0, untracked.stdout + untracked.stderr);
            assert.doesNotMatch(untracked.stderr, /a catalog the base does not have/);

            repo.write('webapp/channels/src/i18n/fr.json', json({'app.title': 'Paramètres du canal'}));
            repo.git('add', 'webapp/channels/src/i18n/fr.json');
            try {
                const staged = repo.run('check_changes.mjs', '--base', base);
                assert.equal(staged.status, 0, staged.stdout + staged.stderr);
            } finally {
                repo.git('rm', '-q', '-f', 'webapp/channels/src/i18n/fr.json');
            }
        });

        test('passes an empty new locale catalog', () => {
            const r = withEdits({'webapp/channels/src/i18n/fr.json': () => '{}\n', 'server/i18n/fr.json': () => '[]\n'});
            assert.equal(r.status, 0, r.stdout + r.stderr);
        });

        test('passes catalog changes committed on a feature branch, as CI sees them', () => {
            const r = committed('feature/rebrand', () => {
                repo.write(RU, ruTitle(repo.read(RU)));
                repo.git('mv', SERVER_DE, 'server/i18n/de.json.bak');
                repo.write('server/i18n/fr.json', '[]\n');
            });
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.match(r.stdout, ONLY_EN);
        });

        test('passes a nested file that looks like a catalog, in either surface', () => {
            const r = withEdits({
                'webapp/channels/src/i18n/sub/x.json': () => json({'app.title': 'x'}),
                'server/i18n/sub/x.json': () => '[]\n',
            });
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.deepEqual(errorLines(r), []);
        });

        test('passes en.json changes that keep their descriptions, alongside a catalog change', () => {
            const r = withEdits({
                [EN]: jsonEdit((b) => {
                    b['app.added'] = {defaultMessage: 'Export', description: 'Button that exports the channel'};
                }),
                [RU]: ruTitle,
            });
            assert.equal(r.status, 0, r.stdout + r.stderr);
        });

        test('still fails a key added to en.json with no description, alongside catalog changes', () => {
            const w = withEdits({[EN]: undescribedKey, [RU]: ruTitle, [DE]: () => null});
            assert.equal(w.status, 1, w.stdout + w.stderr);
            assert.deepEqual(errorLines(w).length, 1, w.stderr);
            assert.match(w.stderr, /webapp\/channels\/src\/i18n\/en\.json: app\.added: added with no description/);
            assert.doesNotMatch(w.stderr, OUTSIDE);

            const s = withEdits({
                [SERVER_EN]: jsonEdit((b) => {
                    b.push({id: 'api.added', translation: 'Export failed', description: ''});
                }),
                [SERVER_RU]: jsonEdit((b) => b.pop()),
            });
            assert.equal(s.status, 1, s.stdout + s.stderr);
            assert.match(s.stderr, /server\/i18n\/en\.json: api\.added: added with no description/);
            assert.doesNotMatch(s.stderr, OUTSIDE);
        });

        test('fails a changed baseline, naming it', () => {
            const r = withEdits({[BASELINE]: moveBaseline});
            assert.equal(r.status, 1, r.stdout + r.stderr);
            assert.deepEqual(errorLines(r), [
                'error: i18n/baseline.json: changed outside a translation run. Only a translations/* branch changes i18n/baseline.json; revert it, and the next translation run does it',
            ]);
            assert.match(r.stdout, /outside a translation run, so only en\.json is checked: 1 error\(s\)/);
        });

        test('fails a baseline change together with catalog changes with exactly one error, about the baseline', () => {
            const r = withEdits({
                [BASELINE]: moveBaseline,
                [RU]: ruTitle,
                [SERVER_DE]: () => null,
                'server/i18n/fr.json': () => '[]\n',
            });
            assert.equal(r.status, 1, r.stdout + r.stderr);
            const errors = errorLines(r);
            assert.equal(errors.length, 1, r.stderr);
            assert.match(errors[0], /^error: i18n\/baseline\.json: changed outside a translation run/);
            assert.match(r.stdout, /: 1 error\(s\)/);
        });

        test('fails a deleted baseline', () => {
            const r = withEdits({[BASELINE]: () => null});
            assert.equal(r.status, 1, r.stdout + r.stderr);
            assert.match(r.stderr, /i18n\/baseline\.json: changed outside a translation run/);
        });

        test('fails a baseline change committed on a feature branch, or renamed away', () => {
            const moved = committed('feature/baseline', () => repo.write(BASELINE, moveBaseline(repo.read(BASELINE))));
            assert.equal(moved.status, 1, moved.stdout + moved.stderr);
            assert.match(moved.stderr, /i18n\/baseline\.json: changed outside a translation run/);

            const renamed = committed('feature/baseline-mv', () => repo.git('mv', BASELINE, 'i18n/baseline.old.json'));
            assert.equal(renamed.status, 1, renamed.stdout + renamed.stderr);
            assert.match(renamed.stderr, /i18n\/baseline\.json: changed outside a translation run/);
        });

        test('passes a file that only looks like the baseline', () => {
            const r = withEdits({
                'i18n/sub/baseline.json': () => '{}\n',
                'webapp/channels/src/i18n/baseline.json': () => '{}\n',
            });
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.doesNotMatch(r.stderr, OUTSIDE);
        });
    });

    describe('on a translations/* branch with I18N_TRANSLATION_RUN=false', () => {
        before(() => repo.git('checkout', '-q', '-b', 'translations/x', 'master'));
        after(() => repo.git('checkout', '-q', 'master'));
        const off = {I18N_TRANSLATION_RUN: 'false'};

        test('passes a catalog change, checking only en.json', () => {
            const r = withEdits({[RU]: ruTitle, [SERVER_DE]: () => null}, off);
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.match(r.stdout, ONLY_EN);
            assert.doesNotMatch(r.stdout, /checked as a translation run/);
        });

        test('fails a baseline change', () => {
            const r = withEdits({[BASELINE]: moveBaseline, [RU]: ruTitle}, off);
            assert.equal(r.status, 1, r.stdout + r.stderr);
            assert.equal(errorLines(r).length, 1, r.stderr);
            assert.match(r.stderr, /i18n\/baseline\.json: changed outside a translation run/);
        });

        test('fails a key added to en.json with no description', () => {
            const r = withEdits({[EN]: undescribedKey, [RU]: ruTitle}, off);
            assert.equal(r.status, 1, r.stdout + r.stderr);
            assert.match(r.stderr, /en\.json: app\.added: added with no description/);
        });

        test('goes by the branch name when the variable is unset, and treats the edit as a translation', () => {
            const r = withEdits({[RU]: ruTitle});
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.doesNotMatch(r.stdout, ONLY_EN);
        });
    });

    describe('with I18N_TRANSLATION_RUN=true', () => {
        const on = {I18N_TRANSLATION_RUN: 'true'};

        test('still holds a hand edit to the translation rules, on any branch', () => {
            const bad = withEdits({[RU]: jsonEdit((b) => {
                b['app.title'] = 'Настройки {count, plural, one {канала} other {каналов}}';
            })}, on);
            assert.equal(bad.status, 1, bad.stdout + bad.stderr);
            assert.match(bad.stderr, /ru\.json: app\.title: .*count/);
            assert.doesNotMatch(bad.stdout, ONLY_EN);

            const good = withEdits({[RU]: ruTitle}, on);
            assert.equal(good.status, 0, good.stdout + good.stderr);
        });

        test('does not report a moved baseline as changed outside a translation run', () => {
            const r = withEdits({[BASELINE]: moveBaseline}, on);
            assert.doesNotMatch(r.stderr, OUTSIDE);
        });

        test('a finished run passes, and still fails a translation outside its worklist', () => {
            repo.git('checkout', '-q', 'translations/test');
            try {
                const ok = repo.run('check_changes.mjs', '--base', base);
                assert.equal(ok.status, 0, ok.stdout + ok.stderr);
                assert.match(ok.stdout, /checked as a translation run/);

                const r = withEdits({[RU]: ruTitle});
                assert.equal(r.status, 1, r.stdout + r.stderr);
                assert.match(r.stderr, /translation run: webapp\/channels\/src\/i18n\/ru\.json: app\.title changed, but it is not in this locale's worklist/);
                assert.doesNotMatch(r.stderr, OUTSIDE);

                const d = withEdits({[SERVER_DE]: () => null});
                assert.equal(d.status, 1, d.stdout + d.stderr);
                assert.match(d.stderr, /server\/i18n\/de\.json: removed; removing a locale is a pull request of its own/);
            } finally {
                repo.git('checkout', '-q', 'master');
            }
        });
    });
});
