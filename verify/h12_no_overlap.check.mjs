// H12: CreateRoom and MoveRoom take the per-team advisory lock, then run the overlap scan, then
// write, so two concurrent writes cannot both pass the scan. The scan returns ErrConflict on any
// overlapping room but the one being moved; roomsOverlap is evaluated on sample boxes.
import {expect, done, read} from './lib.mjs';

const f = 'workbench/server/store/rooms.go';
const src = read(f);
const fn = (name) => {
    const m = new RegExp(`\\nfunc (\\(s \\*Store\\) )?${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    expect(m, `${f}: ${name} not found`);
    return m ? m[0] : '';
};

const lockFn = fn('lockTeamRooms');
expect((/tx\.ExecContext\(ctx, `SELECT pg_advisory_xact_lock\(hashtext\('wb_rooms:' \|\| \$1\)\)`, teamID\)/).test(lockFn),
    'lockTeamRooms does not take a transaction advisory lock keyed on the team');

for (const [name, team, skip, write] of [
    ['CreateRoom', 'r.TeamID', '""', 'INSERT INTO wb_rooms'],
    ['MoveRoom', 'team', 'id', 'UPDATE wb_rooms SET'],
]) {
    const body = fn(name);
    const lock = body.indexOf(`if err = lockTeamRooms(ctx, tx, ${team}); err != nil {`);
    const scan = body.indexOf(`if err = lockRoomOverlap(ctx, tx, ${team}, ${skip}, `);
    const w = body.indexOf(write);
    expect(lock >= 0, `${name} does not take the per-team advisory lock`);
    expect(scan >= 0, `${name} does not run the overlap scan (skip ${skip})`);
    expect(lock >= 0 && scan > lock, `${name} runs the overlap scan before the advisory lock`);
    expect(scan >= 0 && w > scan, `${name} writes before the overlap scan`);
    expect(body.lastIndexOf('tx.Commit()') > w, `${name} does not commit after the write`);
}

const scanFn = fn('lockRoomOverlap');
expect(scanFn.includes('FROM wb_rooms WHERE team_id = $1 FOR UPDATE`, teamID)'), 'lockRoomOverlap does not read the team\'s rooms FOR UPDATE');
expect((/if o\.ID != skipID && roomsOverlap\(x, y, w, h, o\.X, o\.Y, o\.W, o\.H\) \{\s*clash = true/).test(scanFn), 'lockRoomOverlap does not flag an overlap with another room');
expect((/if clash \{\s*return fmt\.Errorf\("%w[^"]*", ErrConflict\)/).test(scanFn), 'lockRoomOverlap does not return ErrConflict on a clash');

const ov = (/func roomsOverlap\(ax, ay, aw, ah, bx, by, bw, bh int\) bool \{\s*return ([^\n]+)\n\}/).exec(src);
expect(ov, 'roomsOverlap not found');
if (ov) {
    const overlap = new Function('ax', 'ay', 'aw', 'ah', 'bx', 'by', 'bw', 'bh', `return ${ov[1]};`);
    const cases = [
        [[0, 0, 2, 2, 1, 1, 2, 2], true, 'corner overlap'],
        [[0, 0, 4, 4, 1, 1, 1, 1], true, 'contained'],
        [[1, 1, 1, 1, 0, 0, 4, 4], true, 'container'],
        [[0, 0, 2, 2, 0, 0, 2, 2], true, 'same box'],
        [[0, 0, 3, 1, 1, 0, 1, 3], true, 'cross'],
        [[0, 0, 2, 2, 2, 0, 2, 2], false, 'touching right edge'],
        [[0, 0, 2, 2, 0, 2, 2, 2], false, 'touching bottom edge'],
        [[2, 2, 2, 2, 0, 0, 2, 2], false, 'touching corner'],
        [[0, 0, 1, 1, 5, 5, 1, 1], false, 'apart'],
        [[0, 0, 1, 1, 0, 5, 1, 1], false, 'apart vertically, same column'],
        [[0, 0, 1, 1, 5, 0, 1, 1], false, 'apart horizontally, same row'],
    ];
    for (const [args, want, label] of cases) {
        expect(overlap(...args) === want, `roomsOverlap(${args.join(',')}) is ${!want}, want ${want} (${label})`);
    }
}
done('H12 rooms no overlap');
