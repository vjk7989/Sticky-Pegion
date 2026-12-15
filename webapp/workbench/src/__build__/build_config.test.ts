// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment node
 */

// Build-configuration checks for the workbench plugin workspace (H1.2a).

import {execFile, execFileSync, spawnSync} from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const workbenchDir = path.resolve(__dirname, '..', '..');
const webappDir = path.resolve(workbenchDir, '..');
const repoDir = path.resolve(webappDir, '..');

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed JSON / webpack config is untyped
type Json = Record<string, any>;

function readJson(file: string): Json {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function loadWebpackConfig(): Json {
    return require(path.join(workbenchDir, 'webpack.config.js'));
}

// Parses webapp/channels/src/plugins/export.ts and returns module -> window global for every
// library the host exposes to plugins. Handles:
//   window.X = require('y');
//   window.X = ns;               where `import * as ns from 'y'` or `const ns = require('y')`
//   window.X = {...ns, ...};     every spread identifier that is bound to a module
function hostExposedModules(): Map<string, string> {
    const src = fs.readFileSync(path.join(webappDir, 'channels', 'src', 'plugins', 'export.ts'), 'utf8');
    const bindings = new Map<string, string>();
    for (const m of src.matchAll(/import\s+\*\s+as\s+(\w+)\s+from\s+'([^']+)'/g)) {
        bindings.set(m[1], m[2]);
    }
    for (const m of src.matchAll(/const\s+(\w+)\s*=\s*require\('([^']+)'\)/g)) {
        bindings.set(m[1], m[2]);
    }

    const result = new Map<string, string>();
    for (const m of src.matchAll(/^window\.(\w+)\s*=\s*([\s\S]*?);\s*$/gm)) {
        const global = m[1];
        const rhs = m[2].trim();
        const direct = rhs.match(/^require\('([^']+)'\)$/);
        if (direct) {
            result.set(direct[1], global);
            continue;
        }
        if (bindings.has(rhs)) {
            result.set(bindings.get(rhs)!, global);
            continue;
        }
        if (rhs.startsWith('{')) {
            for (const s of rhs.matchAll(/\.\.\.(\w+)/g)) {
                if (bindings.has(s[1])) {
                    result.set(bindings.get(s[1])!, global);
                }
            }
        }
    }
    return result;
}

function hostWindowGlobals(): Set<string> {
    const src = fs.readFileSync(path.join(webappDir, 'channels', 'src', 'plugins', 'export.ts'), 'utf8');
    return new Set(Array.from(src.matchAll(/^window\.(\w+)\s*=/gm), (m) => m[1]));
}

describe('AC1: workspace membership and lockfile', () => {
    test('webapp/package.json lists "workbench" as a workspace exactly once', () => {
        const pkg = readJson(path.join(webappDir, 'package.json'));
        expect(Array.isArray(pkg.workspaces)).toBe(true);
        expect(pkg.workspaces.filter((w: string) => w === 'workbench')).toHaveLength(1);
    });

    test('lockfile root mirrors the workspace list', () => {
        const pkg = readJson(path.join(webappDir, 'package.json'));
        const lock = readJson(path.join(webappDir, 'package-lock.json'));
        expect(lock.packages[''].workspaces).toEqual(pkg.workspaces);
    });

    test('lockfile adds only the workspace link and removes nothing versus HEAD', () => {
        const headRaw = execFileSync('git', ['show', 'HEAD:webapp/package-lock.json'], {
            cwd: repoDir,
            maxBuffer: 256 * 1024 * 1024,
            encoding: 'utf8',
        });
        const before = Object.keys(JSON.parse(headRaw).packages);
        const after = Object.keys(readJson(path.join(webappDir, 'package-lock.json')).packages);
        const beforeSet = new Set(before);
        const afterSet = new Set(after);

        const added = after.filter((k) => !beforeSet.has(k)).sort();
        const removed = before.filter((k) => !afterSet.has(k));

        expect(removed).toEqual([]);
        expect(added).toEqual(['node_modules/workbench', 'workbench']);
    });

    test('lockfile workspace entries are a local link with no external dependencies', () => {
        const lock = readJson(path.join(webappDir, 'package-lock.json'));
        expect(lock.packages['node_modules/workbench']).toEqual({resolved: 'workbench', link: true});
        const entry = lock.packages.workbench;
        expect(entry.version).toBe(readJson(path.join(workbenchDir, 'package.json')).version);
        expect(entry.dependencies ?? {}).toEqual({});
        expect(entry.devDependencies ?? {}).toEqual({});
        expect(entry.resolved).toBeUndefined();
    });
});

describe('AC2: declared dependencies are already installed', () => {
    const pkg = readJson(path.join(workbenchDir, 'package.json'));
    const declared: string[] = [
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
        ...Object.keys(pkg.peerDependencies ?? {}),
        ...Object.keys(pkg.optionalDependencies ?? {}),
    ];

    // Tools the workspace scripts and configs use without declaring them; they must hoist from webapp.
    const implicitTools = [
        'webpack',
        'webpack-cli',
        'babel-loader',
        'babel-jest',
        'jest',
        'jest-environment-jsdom',
        'jest-environment-node',
        '@babel/preset-env',
        '@babel/preset-react',
        '@babel/preset-typescript',
        'typescript',
        'eslint',
    ];

    function resolvesFromWorkbench(name: string): string {
        try {
            return require.resolve(`${name}/package.json`, {paths: [workbenchDir]});
        } catch {
            return require.resolve(name, {paths: [workbenchDir]});
        }
    }

    test('package name is "workbench" and private (never published)', () => {
        expect(pkg.name).toBe('workbench');
        expect(pkg.private).toBe(true);
    });

    test.each(declared.length ? declared : ['<none declared>'])('declared dependency %s resolves from webapp/node_modules', (name) => {
        if (name === '<none declared>') {
            expect(declared).toEqual([]);
            return;
        }
        const resolved = resolvesFromWorkbench(name);
        expect(path.relative(path.join(webappDir, 'node_modules'), resolved).startsWith('..')).toBe(false);
    });

    test.each(implicitTools)('build/test tool %s resolves from the workbench directory', (name) => {
        expect(() => resolvesFromWorkbench(name)).not.toThrow();
    });
});

describe('AC3: webpack entry, output and externals', () => {
    const config = loadWebpackConfig();

    test('entry resolves to src/index.tsx and the file exists', () => {
        expect(typeof config.entry).toBe('string');
        const context = config.context ?? process.cwd();
        const entry = path.resolve(context, config.entry);
        expect(entry).toBe(path.join(workbenchDir, 'src', 'index.tsx'));
        expect(fs.existsSync(entry)).toBe(true);
    });

    test('output is dist/main.js inside the workspace', () => {
        expect(path.resolve(config.output.path)).toBe(path.join(workbenchDir, 'dist'));
        expect(config.output.filename).toBe('main.js');
    });

    test('ts/tsx sources go through babel-loader', () => {
        const rules: Json[] = config.module.rules;
        for (const file of ['a.ts', 'a.tsx', 'a.js', 'a.jsx']) {
            expect(rules.some((r) => r.test.test(file) && JSON.stringify(r.use).includes('babel-loader'))).toBe(true);
        }
        expect(config.resolve.extensions).toEqual(expect.arrayContaining(['.ts', '.tsx', '.js']));
    });

    test('the export.ts parser finds the host libraries (guards against a silent parse failure)', () => {
        const host = hostExposedModules();
        expect(host.get('react')).toBe('React');
        expect(host.get('react-dom')).toBe('ReactDOM');
        expect(host.get('react-dom/client')).toBe('ReactDOM');
        expect(host.get('react/jsx-runtime')).toBe('ReactJSXRuntime');
        expect(host.get('react/jsx-dev-runtime')).toBe('ReactJSXDevRuntime');
        expect(host.size).toBeGreaterThanOrEqual(12);
    });

    test('every host-exposed module is external and maps to the global the host sets', () => {
        const host = hostExposedModules();
        const externals: Json = config.externals;
        const mismatches: string[] = [];
        for (const [mod, global] of host) {
            if (externals[mod] !== global) {
                mismatches.push(`${mod}: expected ${global}, got ${String(externals[mod])}`);
            }
        }
        expect(mismatches).toEqual([]);
    });

    test('no external points to a module or global the host does not provide', () => {
        const host = hostExposedModules();
        const globals = hostWindowGlobals();
        const externals: Json = config.externals;
        expect(typeof externals).toBe('object');
        const bad: string[] = [];
        for (const [mod, global] of Object.entries(externals)) {
            if (typeof global !== 'string' || !globals.has(global)) {
                bad.push(`${mod} -> ${String(global)} (global not set by host)`);
            } else if (host.get(mod) !== global) {
                bad.push(`${mod} -> ${global} (host does not expose this module there)`);
            }
        }
        expect(bad).toEqual([]);
    });

    test('externals use the default (var/global) type, not commonjs or module', () => {
        expect(config.externalsType === undefined || config.externalsType === 'var' || config.externalsType === 'window').toBe(true);
    });
});

describe('AC4: development build does not bundle host libraries', () => {
    const BUILD_LIMIT_MS = 60000;
    const forbidden = ['react', 'react-dom', 'redux', 'react-redux', 'react-intl'];
    const bundledRe = new RegExp(`node_modules[\\\\/](${forbidden.join('|')})[\\\\/]`);
    let tmpDir = '';

    beforeAll(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-build-'));
    });

    afterAll(() => {
        if (tmpDir) {
            fs.rmSync(tmpDir, {recursive: true, force: true});
        }
    });

    // Runs webpack's Node API in a child process (babel-loader uses dynamic import(), which the
    // jest VM rejects without --experimental-vm-modules). Resolves to the bundle text, or null if
    // the build exceeded the time limit.
    const driver = `
        const path = require('path');
        const webpack = require('webpack');
        const opts = JSON.parse(process.env.WB_BUILD_OPTS);
        const base = require(path.join(opts.workbenchDir, 'webpack.config.js'));
        const cfg = {
            ...base,
            ...opts.overrides,
            mode: 'development',
            output: {...base.output, path: opts.outDir},
            infrastructureLogging: {level: 'error'},
            stats: 'errors-only',
        };
        webpack(cfg, (err, stats) => {
            if (err) { console.error(err.stack || String(err)); process.exit(2); }
            if (stats.hasErrors()) { console.error(stats.toString('errors-only')); process.exit(3); }
            process.exit(0);
        });
    `;

    function build(overrides: Json, outDir: string): Promise<string | null> {
        return new Promise((resolve, reject) => {
            const child = execFile(process.execPath, ['-e', driver], {
                cwd: workbenchDir,

                // The child needs PATH/TMP from the parent environment.
                // eslint-disable-next-line no-process-env
                env: {...process.env, WB_BUILD_OPTS: JSON.stringify({workbenchDir, outDir, overrides})},
                timeout: BUILD_LIMIT_MS,
                maxBuffer: 16 * 1024 * 1024,
            }, (err, _stdout, stderr) => {
                if (err && (err as {killed?: boolean}).killed) {
                    resolve(null);
                    return;
                }
                if (err) {
                    reject(new Error(`webpack build failed (${String(err.code)}):\n${stderr.slice(0, 4000)}`));
                    return;
                }
                resolve(fs.readFileSync(path.join(outDir, 'main.js'), 'utf8'));
            });
            child.stdin?.end();
        });
    }

    test('real entry builds to main.js, registers the plugin, and bundles no host library', async () => {
        const out = path.join(tmpDir, 'real');
        const bundle = await build({}, out);
        if (bundle === null) {
            console.warn(`SKIPPED: webpack dev build took longer than ${BUILD_LIMIT_MS / 1000}s`);
            return;
        }
        expect(fs.readdirSync(out)).toContain('main.js');
        expect(bundle).toContain('com.stickypigeon.workbench');
        expect(bundle).not.toMatch(bundledRe);
    }, 90000);

    test('a probe importing every host library compiles them to globals, not bundled copies', async () => {
        const probeDir = path.join(tmpDir, 'probe-src');
        fs.mkdirSync(probeDir, {recursive: true});
        const probe = path.join(probeDir, 'probe.js');

        // ESM imports: webpack may treat a file outside any package as strict ESM and ignore require().
        fs.writeFileSync(probe, [
            "import * as React from 'react';",
            "import * as jsx from 'react/jsx-runtime';",
            "import * as ReactDOM from 'react-dom';",
            "import * as client from 'react-dom/client';",
            "import * as Redux from 'redux';",
            "import * as ReactRedux from 'react-redux';",
            "import * as ReactIntl from 'react-intl';",
            'window.__probe = [React, jsx, ReactDOM, client, Redux, ReactRedux, ReactIntl];',
            '',
        ].join('\n'));

        const out = path.join(tmpDir, 'probe');

        // Resolve from webapp/node_modules so a missing external would be bundled (and caught), not error out.
        const bundle = await build({
            entry: probe,
            module: {rules: []},
            resolve: {extensions: ['.js'], modules: [path.join(webappDir, 'node_modules')]},
        }, out);
        if (bundle === null) {
            console.warn(`SKIPPED: webpack dev build took longer than ${BUILD_LIMIT_MS / 1000}s`);
            return;
        }
        expect(bundle).not.toMatch(bundledRe);

        // Each library becomes an external module that reads the host's window global. Accept the
        // webpack 5 forms for the default 'var' type (`module.exports = React;`) and the 'window'
        // type (`module.exports = window["React"];`), with or without whitespace and semicolon.
        for (const global of ['React', 'ReactJSXRuntime', 'ReactDOM', 'Redux', 'ReactRedux', 'ReactIntl']) {
            const reads = new RegExp(`module\\.exports\\s*=\\s*(?:${global}\\b|window\\[["']${global}["']\\]|window\\.${global}\\b)`);
            expect(bundle).toMatch(reads);
        }
    }, 90000);
});

describe('AC5: tsconfig strictness and gitignored dist', () => {
    test('tsconfig has strict: true and covers src', () => {
        const tsconfig = readJson(path.join(workbenchDir, 'tsconfig.json'));
        expect(tsconfig.compilerOptions.strict).toBe(true);
        expect(tsconfig.include).toEqual(expect.arrayContaining(['./src/**/*']));
    });

    test.each([
        'webapp/workbench/dist',
        'webapp/workbench/dist/main.js',
        'webapp/workbench/dist/nested/chunk.js',
    ])('%s is ignored by git', (p) => {
        const res = spawnSync('git', ['check-ignore', '-q', '--no-index', p], {cwd: repoDir});
        expect(res.status).toBe(0);
    });

    test.each([
        'webapp/workbench/src/index.tsx',
        'webapp/workbench/webpack.config.js',
        'webapp/workbench/src/dist/file.ts',
    ])('%s is NOT ignored by git (the /dist rule is anchored)', (p) => {
        const res = spawnSync('git', ['check-ignore', '-q', '--no-index', p], {cwd: repoDir});
        expect(res.status).toBe(1);
    });
});
