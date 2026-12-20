// H12: the office grid is 12 columns by 24 rows and a room side is 1 to 6. roomGeometry enforces it
// (its cases are evaluated on boundary boxes), CreateRoom and MoveRoom call it before writing, and
// the table's CHECK keeps x, y >= 0 and w, h >= 1.
import {expect, done, read} from './lib.mjs';

const f = 'workbench/server/store/rooms.go';
const src = read(f);
const konst = (name) => {
    const m = new RegExp(`^\\s+${name}\\s+= (\\d+)$`, 'm').exec(src);
    return m ? Number(m[1]) : NaN;
};
const gridCols = konst('gridCols');
const gridRows = konst('gridRows');
const maxRoomSide = konst('maxRoomSide');
expect(gridCols === 12, `gridCols is ${gridCols}, want 12`);
expect(gridRows === 24, `gridRows is ${gridRows}, want 24`);
expect(maxRoomSide === 6, `maxRoomSide is ${maxRoomSide}, want 6`);

const geo = (/func roomGeometry\(x, y, w, h int\) error \{\s*switch \{([\s\S]*?)\n\t\}\n\treturn nil\n\}/).exec(src);
expect(geo, 'roomGeometry not found');
if (geo) {
    const conds = [...geo[1].matchAll(/\n\tcase (.+):\n\t\treturn invalid\(/g)].map((m) => m[1]);
    expect(conds.length === 3, `roomGeometry has ${conds.length} rejecting cases, want 3`);
    const bad = new Function('x', 'y', 'w', 'h', 'gridCols', 'gridRows', 'maxRoomSide',
        `return ${conds.map((c) => `(${c})`).join(' || ') || 'false'};`);
    const ok = (x, y, w, h) => !bad(x, y, w, h, gridCols, gridRows, maxRoomSide);
    const cases = [
        [[0, 0, 1, 1], true], [[-1, 0, 1, 1], false], [[0, -1, 1, 1], false],
        [[0, 0, 0, 1], false], [[0, 0, 1, 0], false], [[0, 0, 6, 6], true],
        [[0, 0, 7, 1], false], [[0, 0, 1, 7], false],
        [[6, 18, 6, 6], true], [[7, 0, 6, 1], false], [[0, 19, 1, 6], false],
        [[11, 23, 1, 1], true], [[12, 0, 1, 1], false], [[0, 24, 1, 1], false],
    ];
    for (const [args, want] of cases) {
        expect(ok(...args) === want, `roomGeometry(${args.join(',')}) ${want ? 'rejects a valid box' : 'accepts an invalid box'}`);
    }
}

for (const [name, call, write] of [
    ['CreateRoom', 'roomGeometry(r.X, r.Y, r.W, r.H)', 'INSERT INTO wb_rooms'],
    ['MoveRoom', 'roomGeometry(x, y, w, h)', 'UPDATE wb_rooms SET'],
]) {
    const m = new RegExp(`\\nfunc \\(s \\*Store\\) ${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    const body = m ? m[0] : '';
    const g = body.indexOf(`if err = ${call}; err != nil {`);
    expect(g >= 0, `${name} does not validate the box with roomGeometry`);
    expect(g >= 0 && body.indexOf(write) > g, `${name} writes before roomGeometry`);
}

const sql = read('workbench/server/store/migrations/000011_rooms.up.sql');
expect(sql.includes('CHECK (x >= 0 AND y >= 0 AND w >= 1 AND h >= 1)'), '000011_rooms.up.sql: wb_rooms lacks CHECK (x >= 0 AND y >= 0 AND w >= 1 AND h >= 1)');
done('H12 rooms grid bounds');
