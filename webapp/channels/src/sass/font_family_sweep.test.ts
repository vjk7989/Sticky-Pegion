// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// F2: font-family sweep, Open Sans -> DM Sans, across non-test webapp source.

const channelsRoot = path.resolve(__dirname, '../..');
const webappRoot = path.dirname(channelsRoot);
const repoRoot = path.dirname(webappRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const typographyPath = path.join(sassDir, 'base', '_typography.scss');

const SOURCE_EXT = /\.(scss|css|ts|tsx|js|html)$/;
const TEST_FILE = /\.test\.[jt]sx?$|[\\/]__snapshots__[\\/]|[\\/]__mocks__[\\/]/;

// Files owned by another sub-task (SCHEMES); not part of this sweep.
const OTHER_TASK = /scheme|desktop_auth_token|linking_landing|autolink|mattermost-redux[\\/]src[\\/]constants[\\/]general\.ts/;

// "Open Sans" as a family name: any case, any quote, with space, nothing, dash, underscore, plus, %20 or a css escape between.
const OPEN_SANS = /open(?:[\s_+-]|%20|\\20 ?|\\)*sans/i;

// The preserved user-preference class; it names a setting, not a font.
const PRESERVED_CLASS = /font--open_sans\b/g;

const GENERIC_FAMILIES = new Set([
    'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace',
    'emoji', 'math', 'fangsong', 'inherit', 'initial', 'unset', 'revert', 'revert-layer', '-apple-system', 'blinkmacsystemfont',
]);

function namesOpenSans(text: string): boolean {
    return OPEN_SANS.test(text.replace(PRESERVED_CLASS, ''));
}

function walk(dir: string, out: string[] = []): string[] {
    if (!fs.existsSync(dir)) {
        return out;
    }
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
            continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, out);
        } else if (SOURCE_EXT.test(entry.name) && !TEST_FILE.test(full)) {
            out.push(full);
        }
    }
    return out;
}

function sourceRoots(): string[] {
    const roots = [srcDir];
    const platformDir = path.join(webappRoot, 'platform');
    if (fs.existsSync(platformDir)) {
        for (const pkg of fs.readdirSync(platformDir, {withFileTypes: true})) {
            if (pkg.isDirectory()) {
                roots.push(path.join(platformDir, pkg.name, 'src'));
            }
        }
    }
    return roots;
}

function unquote(s: string): string {
    return s.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

// Family names a line declares, from font-family / fontFamily / font shorthand / canvas font strings,
// or from a bare continuation line of a multi-line stack ("'DM Sans',").
function familiesIn(line: string): string[] {
    const code = line.replace(/\/\/.*$|\/\*.*?\*\//g, '').trim();
    let value: string | undefined;
    const decl = code.match(/(?:font-family|fontFamily)\s*:\s*(.+)$/);
    const shorthand = code.match(/(?:^|[\s{;.])font\s*[:=]\s*(.+)$/);
    if (decl) {
        value = decl[1];
    } else if (shorthand) {
        const afterSize = shorthand[1].match(/(?:^|[\s'"`])[\d.]+(?:px|em|rem|pt|%)(?:\s*\/\s*[\w.%]+)?\s+(.+)$/);
        value = afterSize ? afterSize[1] : undefined;
    } else if ((/^(['"])[^'"]+\1\s*,?$/).test(code)) {
        value = code;
    }
    if (!value) {
        return [];
    }
    value = value.replace(/[;]+\s*$/, '').replace(/,\s*$/, '').trim();
    for (const q of ['\'', '"', '`']) {
        // Drop the closing quote of a surrounding JS string ('12px DM Sans').
        if (value.split(q).length % 2 === 0 && value.endsWith(q)) {
            value = value.slice(0, -1).trim();
        }
    }
    const wrapped = value.match(/^(['"`])(.*)\1$/);
    if (wrapped && (/[,'"]/).test(wrapped[2])) {
        // A JS string holding a whole CSS stack: '"DM Sans", sans-serif'.
        value = wrapped[2];
    }
    return value.split(',').
        map((part) => unquote(unquote(part.replace(/!important/, '')))).
        filter((name) => name && !GENERIC_FAMILIES.has(name.toLowerCase()) && !(/[$#{}()]/).test(name));
}

function fontFaceFamilies(): Set<string> {
    const css = fs.readFileSync(typographyPath, 'utf8');
    const out = new Set<string>();
    for (const block of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
        const fam = block[1].match(/font-family\s*:\s*([^;]+);/);
        if (fam) {
            out.add(unquote(fam[1]));
        }
    }
    return out;
}

function loadSass() {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const candidates = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error(`sass not found in ${candidates.join(' or ')}`);
    }
    return require(entry);
}

function git(args: string[]): string {
    return execFileSync('git', args, {cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore']});
}

let gitAvailable = true;
try {
    git(['rev-parse', '--verify', 'HEAD']);
} catch {
    gitAvailable = false;
}

type Pair = {file: string; removed: string; added: string};

// Every uncommitted webapp source change whose removed side named Open Sans.
function sweepDiff(): {files: string[]; pairs: Pair[]; unpaired: string[]} {
    const names = git(['diff', '--name-only', 'HEAD', '--', 'webapp/channels/src', 'webapp/platform']).
        split('\n').map((s) => s.trim()).filter(Boolean).
        filter((f) => SOURCE_EXT.test(f) && !TEST_FILE.test(f) && !OTHER_TASK.test(f));
    const files: string[] = [];
    const pairs: Pair[] = [];
    const unpaired: string[] = [];
    for (const file of names) {
        const diff = git(['diff', '-U0', 'HEAD', '--', file]).replace(/\r/g, '');
        const hunks = diff.split(/^@@[^\n]*@@[^\n]*$/m).slice(1);
        let touched = false;
        for (const hunk of hunks) {
            const lines = hunk.split('\n');
            const removed = lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).map((l) => l.slice(1));
            const added = lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
            if (!removed.some(namesOpenSans)) {
                continue;
            }
            touched = true;
            if (removed.length !== added.length) {
                unpaired.push(`${file}: hunk has ${removed.length} removed vs ${added.length} added lines`);
                continue;
            }
            removed.forEach((r, i) => pairs.push({file, removed: r, added: added[i]}));
        }
        if (touched) {
            files.push(file);
        }
    }
    return {files, pairs, unpaired};
}

describe('Open Sans detector (self-check)', () => {
    test.each([
        "font-family: 'Open Sans', sans-serif;",
        'font-family: "Open Sans";',
        'font-family: Open Sans;',
        "font-family: 'Open sans', sans-serif;",
        "font-family: 'open   sans';",
        'font-family: OpenSans;',
        'font-family: open-sans, sans-serif;',
        "ctx.font = '12px Open Sans';",
        'ctx.font = `bold 12px "Open Sans", sans-serif`;',
        "fontFamily: '\"Open Sans\", sans-serif',",
        'style={{fontFamily: "Open Sans"}}',
        'font: 600 14px/20px Open Sans, sans-serif;',
        '<link href="https://fonts.googleapis.com/css?family=Open+Sans">',
        'font-family: Open%20Sans;',
        'font-family: Open\\ Sans;',
        "<body class='font--open_sans'> <span style=\"font-family: 'Open Sans'\">",
    ])('flags %s', (line) => {
        expect(namesOpenSans(line)).toBe(true);
    });

    test.each([
        '',
        "<body class='font--open_sans enable-animations'>",
        '.app__body.font--open_sans {',
        "font-family: 'DM Sans', sans-serif;",
        'font-family: Metropolis, sans-serif;',
        'const opener = sansSerif;',
    ])('does not flag %j', (line) => {
        expect(namesOpenSans(line)).toBe(false);
    });

    test('family parser reads declarations, shorthands, canvas strings and stack continuations', () => {
        expect(familiesIn("font-family: 'DM Sans', 'Helvetica Neue', sans-serif;")).toEqual(['DM Sans', 'Helvetica Neue']);
        expect(familiesIn("fontFamily: '\"DM Sans\", sans-serif',")).toEqual(['DM Sans']);
        expect(familiesIn('font: 600 14px/20px "DM Sans", sans-serif;')).toEqual(['DM Sans']);
        expect(familiesIn("ctx.font = '12px DM Sans';")).toEqual(['DM Sans']);
        expect(familiesIn("    'DM Sans',")).toEqual(['DM Sans']);
        expect(familiesIn("// keeps the admin console's DM Sans")).toEqual([]);
        expect(familiesIn('font-family: $font-family;')).toEqual([]);
        expect(familiesIn('')).toEqual([]);
    });
});

describe('AC1: no Open Sans family in non-test webapp source', () => {
    const files = sourceRoots().flatMap((root) => walk(root));

    test('scans a non-trivial file set from channels/src and platform/*/src', () => {
        expect(files.length).toBeGreaterThan(1000);
        expect(files.some((f) => f.includes(`${path.sep}platform${path.sep}`))).toBe(true);
    });

    test('no file names Open Sans outside the preserved font--open_sans class', () => {
        const offenders: string[] = [];
        for (const file of files) {
            const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
            lines.forEach((line, i) => {
                if (namesOpenSans(line)) {
                    offenders.push(`${path.relative(webappRoot, file)}:${i + 1}: ${line.trim()}`);
                }
            });
        }
        expect(offenders).toEqual([]);
    });

    test('the preserved preference class is still present where it is expected', () => {
        expect(fs.readFileSync(path.join(srcDir, 'root.html'), 'utf8')).toMatch(/class=['"][^'"]*\bfont--open_sans\b/);
        expect(fs.readFileSync(typographyPath, 'utf8')).toMatch(/\.app__body\.font--open_sans\s*\{[^}]*font-family:\s*['"]DM Sans['"],\s*sans-serif/);
    });
});

if (!gitAvailable) {
    console.warn('font_family_sweep.test: git or HEAD unavailable, the diff-based AC2/AC4 checks pass vacuously.');
}

describe('AC2/AC4: diff of the sweep against HEAD', () => {
    const {files, pairs, unpaired} = gitAvailable ? sweepDiff() : {files: [], pairs: [], unpaired: []};
    const hasDiff = files.length > 0;
    if (gitAvailable && !hasDiff) {
        console.warn('font_family_sweep.test: no uncommitted Open Sans -> DM Sans diff against HEAD; diff checks are vacuous.');
    }

    test('every hunk that removed Open Sans adds the same number of lines (one-for-one replacement)', () => {
        expect(unpaired).toEqual([]);
    });

    test('each changed line differs only in the family token (Open Sans -> DM Sans, fallbacks unchanged)', () => {
        const mismatches = pairs.
            filter(({removed, added}) => removed.replace(new RegExp(OPEN_SANS.source, 'gi'), 'DM Sans') !== added).
            map(({file, removed, added}) => `${file}\n  - ${removed}\n  + ${added}`);
        expect(mismatches).toEqual([]);
    });

    test('no added line still names Open Sans and every removed Open Sans line has a DM Sans counterpart', () => {
        expect(pairs.filter((p) => namesOpenSans(p.added)).map((p) => `${p.file}: ${p.added}`)).toEqual([]);
        expect(pairs.filter((p) => namesOpenSans(p.removed) && !(/DM Sans/).test(p.added)).map((p) => `${p.file}: ${p.added}`)).toEqual([]);
    });

    test('indentation and trailing punctuation are untouched', () => {
        const bad = pairs.filter(({removed, added}) => removed.match(/^\s*/)![0] !== added.match(/^\s*/)![0] || removed.slice(-1) !== added.slice(-1));
        expect(bad.map((p) => `${p.file}: ${JSON.stringify(p.removed)} -> ${JSON.stringify(p.added)}`)).toEqual([]);
    });

    test('AC4: every family the sweep introduced is declared by an @font-face in _typography.scss', () => {
        const declared = fontFaceFamilies();
        expect(declared.has('DM Sans')).toBe(true);
        const introduced = new Set<string>();
        for (const {removed, added} of pairs) {
            const before = new Set(familiesIn(removed).map((f) => f.toLowerCase()));
            for (const fam of familiesIn(added)) {
                if (!before.has(fam.toLowerCase())) {
                    introduced.add(fam);
                }
            }
        }
        if (hasDiff) {
            expect([...introduced]).toContain('DM Sans');
        }
        expect([...introduced].filter((f) => !declared.has(f))).toEqual([]);
    });

    test('AC4: the sweep keeps the exact family casing used by @font-face ("DM Sans", not "DM sans"/"dm-sans")', () => {
        const wrongCase = pairs.filter((p) => (/dm[\s_-]*sans/i).test(p.added) && !(/DM Sans/).test(p.added));
        expect(wrongCase.map((p) => `${p.file}: ${p.added}`)).toEqual([]);
    });
});

describe('AC3: changed and DM Sans-using scss compiles and emits no Open Sans', () => {
    const sass = loadSass();
    const loadPaths = [sassDir, srcDir];

    // Durable set: every non-test scss under src that names DM Sans, plus any scss in the uncommitted sweep diff.
    const scssFiles = new Set(walk(srcDir).filter((f) => f.endsWith('.scss') && (/DM Sans/).test(fs.readFileSync(f, 'utf8'))));
    if (gitAvailable) {
        for (const f of sweepDiff().files.filter((x) => x.endsWith('.scss'))) {
            scssFiles.add(path.join(repoRoot, f));
        }
    }
    const scssList = [...scssFiles].sort();

    // The webpack entry; partials that cannot compile alone must be reachable from it.
    function compileEntry(): string {
        const styles = fs.readFileSync(path.join(sassDir, 'styles.scss'), 'utf8').
            replace(/^@import\s+['"]~[^'"]+\.css['"];\s*$/gm, '');
        return sass.compileString(styles, {
            loadPaths,
            url: new URL(`file:///${path.join(sassDir, 'styles.scss').replace(/\\/g, '/')}`),
            quietDeps: true,
            logger: sass.Logger.silent,
        }).css;
    }
    let entryCss: string | undefined;

    test('the file set is non-empty', () => {
        expect(scssList.length).toBeGreaterThan(50);
    });

    test.each(scssList.map((f) => [path.relative(srcDir, f), f]))('%s compiles and its CSS has no Open Sans', (_rel, file) => {
        let css: string;
        try {
            css = sass.compile(file, {loadPaths, quietDeps: true, logger: sass.Logger.silent}).css;
        } catch (standaloneError) {
            // Partial needing context: it must live under src/sass (pulled in by styles.scss through the module files).
            const rel = path.relative(sassDir, file);
            expect({file: rel, underSassDir: !rel.startsWith('..'), error: String((standaloneError as Error).message).split('\n')[0]}).
                toEqual(expect.objectContaining({underSassDir: true}));
            entryCss ??= compileEntry();
            css = entryCss;
        }
        expect(css.replace(PRESERVED_CLASS, '')).not.toMatch(OPEN_SANS);
    });

    test('src/sass partials in the sweep are reachable from styles.scss via their folder _module.scss', () => {
        const unreachable: string[] = [];
        for (const file of scssList.filter((f) => !path.relative(sassDir, f).startsWith('..') && path.basename(f).startsWith('_'))) {
            const dir = path.dirname(file);
            const moduleFile = path.join(dir, '_module.scss');
            const name = path.basename(file, '.scss').replace(/^_/, '');
            const moduleSrc = fs.existsSync(moduleFile) ? fs.readFileSync(moduleFile, 'utf8') : '';
            const referenced = new RegExp(`['"](?:\\./)?_?${name.replace(/[-]/g, '\\-')}(?:\\.scss)?['"]`).test(moduleSrc);
            const folderInEntry = new RegExp(`['"]${path.basename(dir)}/module['"]`).test(fs.readFileSync(path.join(sassDir, 'styles.scss'), 'utf8'));
            if (!referenced || !folderInEntry) {
                unreachable.push(path.relative(sassDir, file));
            }
        }
        expect(unreachable).toEqual([]);
    });
});
