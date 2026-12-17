// R3: one --sp-* layer; generated file in sync; four theme blocks; workbench holds names only.
import {execSync} from 'node:child_process';
import {read, expect, done, walk, isTest} from './lib.mjs';

try {
    execSync('node scripts/build_sp_tokens.mjs --check', {cwd: 'webapp/channels', stdio: 'pipe'});
} catch (e) {
    expect(false, 'build_sp_tokens --check failed: ' + String(e.stdout || e.message).trim().split('\n')[0]);
}
const scss = read('webapp/channels/src/sass/base/_sp_tokens.scss');
for (const t of ['light', 'dark', 'custom-light', 'custom-dark']) {
    expect(scss.includes(`html[data-sp-theme="${t}"]`), `no token block for ${t}`);
}
expect(scss.includes(':root {') || scss.startsWith(':root'), 'no :root token block');
for (const v of ['--sp-link', '--sp-danger-text', '--sp-color-scheme']) {
    expect(scss.includes(v + ':'), `token ${v} is not defined`);
}

// Workbench: no colour literals in production source (the label-grey data fallback is allow-listed, ADR-050).
const files = walk('webapp/workbench/src', (p) => (/\.(tsx?|s?css)$/).test(p) && !isTest(p));
for (const f of files) {
    const lines = read(f).split('\n');
    lines.forEach((l, i) => {
        if (l.trim().startsWith('//') || l.trim().startsWith('*')) {
            return;
        }
        if (f.endsWith('meta_manager.tsx') && l.includes("DEFAULT_COLOR_FALLBACK = '#a1a1a1'")) {
            return;
        }
        if ((/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/).test(l)) {
            expect(false, `${f}:${i + 1} colour literal in workbench: ${l.trim().slice(0, 80)}`);
        }
    });
}
done('R3 tokens');
