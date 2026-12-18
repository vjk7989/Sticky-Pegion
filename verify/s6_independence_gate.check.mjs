// S6: the independence scanner passes on the repo (no denylist hit in shipped files).
import {spawnSync} from 'node:child_process';
import {expect, done} from './lib.mjs';

const r = spawnSync('python', ['branding/check_independence.py'], {encoding: 'utf8'});
const lines = `${r.stdout || ''}`.trim().split('\n');
expect(r.status === 0, `check_independence.py exited ${r.status}: ${(r.stderr || '').trim().split('\n').slice(-3).join(' | ')}`);
expect(lines[lines.length - 1].trim() === 'check_independence: OK', `last line is "${lines[lines.length - 1]}", not "check_independence: OK"`);
done('S6 independence gate');
