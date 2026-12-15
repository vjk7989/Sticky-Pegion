// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment node
 */

const {spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPT = path.join(__dirname, 'sweep_font_literals.mjs');

function run(files, ...args) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-'));
    try {
        for (const [name, text] of Object.entries(files)) {
            fs.writeFileSync(path.join(dir, name), text);
        }
        const res = spawnSync(process.execPath, [SCRIPT, ...args, dir], {encoding: 'utf8'});
        const after = Object.fromEntries(Object.keys(files).map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')]));
        return {status: res.status, after};
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
}

describe('sweep_font_literals', () => {
    test('replaces whole stacks, quoted or not, single or multi line, scss or css-in-js', () => {
        const {status, after} = run({
            'a.scss': "a {\n    font-family: 'DM Sans', 'Helvetica Neue', sans-serif;\n    font-family: DM Sans;\n    font-family:\n        \"DM Sans\",\n        sans-serif !important;\n}\n",
            'b.tsx': "const s = {fontFamily: '\"DM Sans\", sans-serif', x: 1, fontFamily: 'DM Sans'};\nconst t = css`\n    font-family: DM Sans, sans-serif;\n`;\n",
            'c.scss': "code {\n    font-family: 'Space Mono', monospace;\n}\n",
        });
        expect(status).toBe(0);
        expect(after['a.scss']).toBe('a {\n    font-family: var(--sp-font-sans);\n    font-family: var(--sp-font-sans);\n    font-family:\n        var(--sp-font-sans) !important;\n}\n');
        expect(after['b.tsx']).toBe("const s = {fontFamily: 'var(--sp-font-sans)', x: 1, fontFamily: 'var(--sp-font-sans)'};\nconst t = css`\n    font-family: var(--sp-font-sans);\n`;\n");
        expect(after['c.scss']).toBe('code {\n    font-family: var(--sp-font-mono);\n}\n');
    });

    test('leaves other families and non-declaration mentions alone', () => {
        const text = "a { font-family: 'IBM Plex Sans', sans-serif; }\n// DM Sans label\nconst label = 'DM Sans';\n";
        expect(run({'a.scss': text}).after['a.scss']).toBe(text);
    });

    test('is idempotent and --check reports pending changes without writing', () => {
        const text = "a { font-family: 'DM Sans', sans-serif; }\n";
        const checked = run({'a.scss': text}, '--check');
        expect(checked.status).toBe(1);
        expect(checked.after['a.scss']).toBe(text);

        const once = run({'a.scss': text}).after['a.scss'];
        const twice = run({'a.scss': once}, '--check');
        expect(twice.status).toBe(0);
        expect(twice.after['a.scss']).toBe(once);
    });
});
