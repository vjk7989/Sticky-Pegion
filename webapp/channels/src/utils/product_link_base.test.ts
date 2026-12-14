// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {
    AboutLinks,
    CloudLinks,
    DocLinks,
    LicenseLinks,
    MattermostLink,
    PRODUCT_LINK_BASE,
} from './constants';

// LTS: webapp link sweep to the placeholder base. Text-level scans over the
// non-test webapp sources (channels/src incl. mattermost-redux, platform/*/src).

const BASE = 'https://stickypigeon.example';
const WEBAPP = path.resolve(__dirname, '..', '..', '..');
const CHANNELS_SRC = path.join(WEBAPP, 'channels', 'src');
const UTILS_CONSTANTS = path.join(CHANNELS_SRC, 'utils', 'constants');
const REDUX_SRC = path.join(CHANNELS_SRC, 'packages', 'mattermost-redux');

// Push proxy hosts are deliberately left untouched by the sweep.
const ALLOWED_PUSH_HOSTS = [
    'ap.push.mattermost.com',
    'eu.push.mattermost.com',
    'global.push.mattermost.com',
    'hpns-de.mattermost.com',
    'push-test.mattermost.com',
    'push.mattermost.com',
    'us.push.mattermost.com',
];

const EXTS = /\.(tsx?|jsx?)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'lib', '__mocks__', 'tests', 'test', 'e2e']);

function isTestFile(file: string): boolean {
    const name = path.basename(file);
    return (/\.test\.[^.]+$/).test(name) || (/\.stories\.[^.]+$/).test(name) || name.startsWith('test_');
}

function walk(dir: string, out: string[] = []): string[] {
    if (!fs.existsSync(dir)) {
        return out;
    }
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) {
                walk(full, out);
            }
        } else if (EXTS.test(entry.name) && !entry.name.endsWith('.d.ts') && !isTestFile(full)) {
            out.push(full);
        }
    }
    return out;
}

function sourceRoots(): string[] {
    const roots = [CHANNELS_SRC];
    const platform = path.join(WEBAPP, 'platform');
    for (const pkg of fs.readdirSync(platform, {withFileTypes: true})) {
        const src = path.join(platform, pkg.name, 'src');
        if (pkg.isDirectory() && fs.existsSync(src)) {
            roots.push(src);
        }
    }
    return roots;
}

const rel = (file: string) => path.relative(WEBAPP, file).split(path.sep).join('/');
const read = (file: string) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

// Drop comment-only lines (license headers, JSDoc, commented-out code).
function codeLines(text: string): Array<[number, string]> {
    const out: Array<[number, string]> = [];
    let inBlock = false;
    text.split('\n').forEach((line, i) => {
        const t = line.trim();
        if (inBlock) {
            if (t.includes('*/')) {
                inBlock = false;
            }
            return;
        }
        if (t.startsWith('/*')) {
            inBlock = !t.includes('*/');
            return;
        }
        if (t.startsWith('//')) {
            return;
        }
        out.push([i + 1, line]);
    });
    return out;
}

const SOURCES = sourceRoots().flatMap((r) => walk(r));
const TEXT = new Map(SOURCES.map((f) => [f, read(f)]));
const USERS = SOURCES.filter((f) => (/\bPRODUCT_LINK_BASE\b/).test(TEXT.get(f)!));

describe('AC1: PRODUCT_LINK_BASE and no mattermost.com URLs in webapp sources', () => {
    test('scan found the source tree (guards against a vacuous pass)', () => {
        expect(SOURCES.length).toBeGreaterThan(1000);
        expect(SOURCES.some((f) => rel(f).startsWith('platform/'))).toBe(true);
        expect(SOURCES.some((f) => rel(f).includes('packages/mattermost-redux/src/'))).toBe(true);
    });

    test('utils/constants exports the placeholder base exactly, no trailing slash', () => {
        expect(PRODUCT_LINK_BASE).toBe(BASE);
        expect(PRODUCT_LINK_BASE.endsWith('/')).toBe(false);
        expect(read(`${UTILS_CONSTANTS}.tsx`)).toMatch(/^export const PRODUCT_LINK_BASE = 'https:\/\/stickypigeon\.example';$/m);
    });

    test('no mattermost.com URL in code except the push/hpns hosts', () => {
        const offenders: string[] = [];
        const pushHosts = new Set<string>();
        const urlRe = /https?:\/\/((?:[A-Za-z0-9-]+\.)*mattermost\.com)(?![A-Za-z0-9-])/gi;
        for (const f of SOURCES) {
            for (const [ln, line] of codeLines(TEXT.get(f)!)) {
                for (const m of line.matchAll(urlRe)) {
                    const host = m[1].toLowerCase();
                    if (host.includes('push') || host.startsWith('hpns-')) {
                        pushHosts.add(host);
                    } else {
                        offenders.push(`${rel(f)}:${ln}: ${m[0]}`);
                    }
                }
            }
        }
        expect(offenders).toEqual([]);
        expect([...pushHosts].sort()).toEqual(ALLOWED_PUSH_HOSTS);
    });

    test('push/hpns hosts in utils/constants are unchanged', () => {
        const text = read(`${UTILS_CONSTANTS}.tsx`);
        for (const host of ALLOWED_PUSH_HOSTS) {
            expect(text).toContain(`'https://${host}'`);
        }
    });

    test('no @mattermost.com email address in code; mailto uses @stickypigeon.example', () => {
        const offenders: string[] = [];
        let mailtos = 0;
        for (const f of SOURCES) {
            for (const [ln, line] of codeLines(TEXT.get(f)!)) {
                if ((/[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)*mattermost\.com(?![A-Za-z0-9-])/i).test(line)) {
                    offenders.push(`${rel(f)}:${ln}`);
                }
                for (const m of line.matchAll(/mailto:([^'"`\s?)}]*)/g)) {
                    if (m[1].includes('@') && !m[1].includes('${')) {
                        mailtos++;
                        if (!m[1].endsWith('@stickypigeon.example')) {
                            offenders.push(`${rel(f)}:${ln}: mailto:${m[1]}`);
                        }
                    }
                }
            }
        }
        expect(offenders).toEqual([]);
        expect(mailtos).toBeGreaterThan(0);
    });
});

function resolvesToUtilsConstants(file: string, mod: string): boolean {
    if (mod === 'utils/constants') {
        return true;
    }
    return mod.startsWith('.') && path.resolve(path.dirname(file), mod) === UTILS_CONSTANTS;
}

const VALUE_IMPORT_RE = /^import\s+(?!type\b)(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s+'([^']+)';/gm;
const LOCAL_CONST_RE = /^(?:export\s+)?const PRODUCT_LINK_BASE = '([^']*)';$/m;

describe('AC2: every user of PRODUCT_LINK_BASE imports or defines it', () => {
    test('there are users to check', () => {
        expect(USERS.length).toBeGreaterThan(50);
    });

    test('each file imports it from utils/constants (or ./constants) or defines it locally — exactly one way', () => {
        const bad: string[] = [];
        for (const f of USERS) {
            const text = TEXT.get(f)!;
            const imports = [...text.matchAll(VALUE_IMPORT_RE)].filter((m) =>
                (/\bPRODUCT_LINK_BASE\b/).test(m[1]));
            const local = LOCAL_CONST_RE.exec(text);
            const viaConstants = imports.filter((m) => resolvesToUtilsConstants(f, m[2]));
            if (imports.length !== viaConstants.length) {
                bad.push(`${rel(f)}: imports PRODUCT_LINK_BASE from ${imports.map((m) => m[2]).join(', ')}`);
            } else if (viaConstants.length + (local ? 1 : 0) !== 1) {
                bad.push(`${rel(f)}: ${viaConstants.length} import(s), ${local ? 'a' : 'no'} local const`);
            } else if (local && local[1] !== BASE) {
                bad.push(`${rel(f)}: local const is '${local[1]}'`);
            }
        }
        expect(bad).toEqual([]);
    });

    test('a local const is used only where utils/ is not importable (mattermost-redux, platform) or in utils/constants itself', () => {
        const bad = USERS.filter((f) => LOCAL_CONST_RE.test(TEXT.get(f)!)).
            filter((f) => !(f.startsWith(REDUX_SRC) || rel(f).startsWith('platform/') || f === `${UTILS_CONSTANTS}.tsx`)).
            map(rel);
        expect(bad).toEqual([]);
    });

    test('mattermost-redux sources never import from utils/', () => {
        const bad = SOURCES.filter((f) => f.startsWith(REDUX_SRC)).
            filter((f) => (/from\s+'utils\//).test(TEXT.get(f)!) || (/require\('utils\//).test(TEXT.get(f)!)).
            map(rel);
        expect(bad).toEqual([]);
    });

    test('report_a_problem selector defines its own base and uses it', () => {
        const f = path.join(REDUX_SRC, 'src', 'selectors', 'entities', 'report_a_problem.ts');
        const text = read(f);
        expect(text).toMatch(LOCAL_CONST_RE);
        // eslint-disable-next-line no-template-curly-in-string
        expect(text).toContain('`${PRODUCT_LINK_BASE}/pl/report_a_problem_unlicensed`');
        expect(text).not.toContain('mattermost.com');
    });
});

// Template text following `${PRODUCT_LINK_BASE}` up to the end of the URL.
const USE_RE = /\$\{PRODUCT_LINK_BASE\}([^`'"\s)\]}]*)/g;
const UTM_ALLOWLIST = [

    // utm params present on the original www.mattermost.com links, preserved as-is
    'channels/src/components/admin_console/feature_discovery/features/ldap.tsx',
    'channels/src/components/admin_console/feature_discovery/features/saml.tsx',
];

describe('AC3: rewritten URLs are well-formed', () => {
    const uses: Array<{file: string; tail: string}> = [];
    for (const f of USERS) {
        for (const m of TEXT.get(f)!.matchAll(USE_RE)) {
            uses.push({file: rel(f), tail: m[1]});
        }
    }

    test('there are template uses to check', () => {
        expect(uses.length).toBeGreaterThan(100);
    });

    test('the base is followed by "/" or ends the URL', () => {
        const bad = uses.filter((u) => u.tail !== '' && !u.tail.startsWith('/')).
            map((u) => `${u.file}: \${PRODUCT_LINK_BASE}${u.tail}`);
        expect(bad).toEqual([]);
    });

    test('no double slash, no leftover host after the base, and every URL parses on the placeholder host', () => {
        const bad: string[] = [];
        for (const u of uses) {
            const tail = u.tail.replace(/\$\{[^}]*$/, '');
            if (tail.startsWith('//') || (/^\/(docs|www|support|developers|api|forum|community|academy|customers|handbook)\./).test(tail)) {
                bad.push(`${u.file}: ${tail}`);
                continue;
            }
            const url = new URL(BASE + tail.replace(/\$\{[^}]*\}/g, 'x'));
            if (url.hostname !== 'stickypigeon.example' || url.pathname.includes('//')) {
                bad.push(`${u.file}: ${tail}`);
            }
        }
        expect(bad).toEqual([]);
    });

    test('no placeholder-base URL is left pointing at a docs.* host in plain strings', () => {
        const bad = SOURCES.filter((f) => (/docs\.stickypigeon\.example|stickypigeon\.example\/\//).test(TEXT.get(f)!)).map(rel);
        expect(bad).toEqual([]);
    });

    test('utm_ params appear only on the preserved original links', () => {
        const withUtm = [...new Set(uses.filter((u) => u.tail.includes('utm_')).map((u) => u.file))].sort();
        expect(withUtm).toEqual(UTM_ALLOWLIST);
    });

    test('docs.mattermost.com maps to /docs/, fragments are preserved', () => {
        expect(CloudLinks.DELINQUENCY_DOCS).toBe(`${BASE}/docs/about/cloud-subscriptions.html#failed-or-late-payments`);
        expect(CloudLinks.BILLING_DOCS).toBe(`${BASE}/docs/product-overview/cloud-subscriptions.html`);
        expect(DocLinks.ABOUT_TEAMS).toBe(`${BASE}/docs/welcome/about-teams.html#team-url`);
    });

    test('mattermost.com paths keep trailing slashes and fragments; customers.* maps to /customers', () => {
        expect(CloudLinks.SELF_HOSTED_PRICING).toBe(`${BASE}/pl/pricing/#self-hosted`);
        expect(CloudLinks.SELF_HOSTED_SIGNUP).toBe(`${BASE}/customers/signup`);
        expect(AboutLinks.TERMS_OF_SERVICE).toBe(`${BASE}/pl/terms-of-use/`);
        expect(LicenseLinks.CONTACT_SALES).toBe(`${BASE}/contact-sales/`);
        expect(MattermostLink).toBe(`${BASE}/`);
    });

    test('query strings are preserved on rewritten links', () => {
        const ldap = TEXT.get(path.join(CHANNELS_SRC, 'components', 'admin_console', 'feature_discovery', 'features', 'ldap.tsx'))!;
        // eslint-disable-next-line no-template-curly-in-string
        expect(ldap).toContain('`${PRODUCT_LINK_BASE}/docs-adldap/?utm_medium=product&utm_source=product-feature-discovery&utm_content=adldap`');
    });
});
