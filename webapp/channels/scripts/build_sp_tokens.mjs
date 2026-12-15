// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Generates src/sass/base/_sp_tokens.scss from src/sass/tokens/sp_tokens.ts.
// Run from webapp/channels: node scripts/build_sp_tokens.mjs [--check]
// Node >= 22.18 strips the TS types natively; on older Node add
// --experimental-strip-types.
/* eslint-disable no-console, no-process-exit */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {renderSpTokensScss} from '../src/sass/tokens/sp_tokens.ts';

const target = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/sass/base/_sp_tokens.scss');
const next = renderSpTokensScss();

if (process.argv.includes('--check')) {
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== next) {
        console.error('_sp_tokens.scss is out of date: run `node scripts/build_sp_tokens.mjs` from webapp/channels.');
        process.exit(1);
    }
} else {
    fs.writeFileSync(target, next);
}
