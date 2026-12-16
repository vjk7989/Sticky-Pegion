// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

// 3b.7.28: Metropolis is gone. Headings use --sp-font-sans (IBM Plex Sans); no source file names the old font.

const srcDir = path.resolve(__dirname, '..');
const fontsDir = path.join(srcDir, 'fonts');
const GUARD = path.basename(__filename);

function walk(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
        const full = path.join(dir, e.name);
        return e.isDirectory() ? walk(full) : [full];
    });
}

const BINARY = /\.(png|jpe?g|gif|svg|ico|woff2?|ttf|eot|mp4|webm|mp3|wav|pdf|zip|gz|webp|apng)$/i;
const files = walk(srcDir).filter((f) => !(/\.test\.[jt]sx?$/).test(f) && path.basename(f) !== GUARD && !BINARY.test(f));

describe('3b.7.28 Metropolis sweep', () => {
    test('the sweep covers source files', () => {
        expect(files.length).toBeGreaterThan(500);
    });

    test('no non-test source file mentions metropolis', () => {
        const offenders = files.filter((f) => (/metropolis/i).test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(srcDir, f));
        expect(offenders).toEqual([]);
    });

    test('no Metropolis font file remains in src/fonts', () => {
        expect(fs.readdirSync(fontsDir).filter((f) => (/metropolis/i).test(f))).toEqual([]);
    });
});
