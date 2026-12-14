// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment node
 */

import * as realPath from 'node:path';

// Parcel's plugin classes store the options passed to them under this symbol (see @parcel/plugin's PluginAPI).
const PARCEL_PLUGIN_CONFIG = Symbol.for('parcel-plugin-config');

type FakeBundle = {
    type: string;
    target: {name: string};
    getMainEntry: () => {filePath: string} | null | undefined;
};

type NameFn = (opts: {bundle: FakeBundle}) => Promise<string | null | undefined>;

type Flavor = 'posix' | 'win32';

const CWD: Record<Flavor, string> = {
    posix: '/home/dev/mattermost/webapp/platform/shared',
    win32: 'C:\\dev\\mattermost\\webapp\\platform\\shared',
};

/**
 * Loads a fresh copy of the namer with `node:path` replaced by the requested platform flavour, whose resolve()
 * treats `cwd` as the working directory, so both platforms can be tested on any host. (Spying on process.cwd does not
 * work: Node's path module reads the real process, not Jest's sandboxed one.)
 */
function loadNamer(flavor: Flavor, cwd = CWD[flavor]): NameFn {
    let name: NameFn | undefined;
    jest.isolateModules(() => {
        jest.doMock('node:path', () => {
            const flavored = jest.requireActual('node:path')[flavor];
            return {...flavored, resolve: (...segments: string[]) => flavored.resolve(cwd, ...segments)};
        });

        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const namer = require('./parcel-namer-shared').default;
        name = namer[PARCEL_PLUGIN_CONFIG].name;
    });

    return name!;
}

function makeBundle(type: string, filePath: string | null, target = 'main'): FakeBundle {
    return {
        type,
        target: {name: target},
        getMainEntry: () => (filePath === null ? null : {filePath}),
    };
}

// The pre-change implementation, kept here to prove POSIX output is unchanged. The old code called
// path.posix.relative('./src', dir), which resolves './src' against the cwd; the fake cwd is applied explicitly here.
async function oldName(bundle: FakeBundle, cwd = CWD.posix): Promise<string | null> {
    const path = realPath.posix;
    const mainEntry = bundle.getMainEntry();
    if (!mainEntry) {
        return null;
    }

    const relativeDir = path.relative(path.resolve(cwd, './src'), path.dirname(mainEntry.filePath));

    let filename;
    if (bundle.type === 'js') {
        filename = path.basename(mainEntry.filePath, path.extname(mainEntry.filePath)) + '.' + bundle.target.name + '.js';
    } else if (bundle.type === 'ts') {
        filename = path.basename(mainEntry.filePath, path.extname(mainEntry.filePath)) + '.d.ts';
    } else {
        filename = bundle.target.name + path.extname(mainEntry.filePath);
    }

    return path.join(relativeDir, filename);
}

function expectCleanName(result: string | null | undefined) {
    expect(typeof result).toBe('string');
    expect(result).not.toMatch(/\\/);
    expect(result).not.toMatch(/^[A-Za-z]:/);
    expect(result).not.toMatch(/(^|\/)\.\.(\/|$)/);
    expect(result).not.toMatch(/^\.?\//);
}

afterEach(() => {
    jest.dontMock('node:path');
});

describe('parcel-namer-shared on Windows paths', () => {
    const root = CWD.win32;

    test('AC1: <pkg>/src/<sub>/index.ts names to <sub>/index.<target>.js', async () => {
        const name = loadNamer('win32');

        const main = await name({bundle: makeBundle('js', `${root}\\src\\utils\\index.ts`, 'main')});
        const mod = await name({bundle: makeBundle('js', `${root}\\src\\utils\\index.ts`, 'module')});

        expect(main).toBe('utils/index.main.js');
        expect(mod).toBe('utils/index.module.js');
        expectCleanName(main);
        expectCleanName(mod);
    });

    test('AC3: nested directories are joined with forward slashes', async () => {
        const name = loadNamer('win32');

        const result = await name({bundle: makeBundle('js', `${root}\\src\\components\\tooltip\\x.tsx`)});

        expect(result).toBe('components/tooltip/x.main.js');
        expectCleanName(result);
    });

    test('AC3: entry directly in src has no leading directory', async () => {
        const name = loadNamer('win32');

        const result = await name({bundle: makeBundle('js', `${root}\\src\\index.ts`)});

        expect(result).toBe('index.main.js');
        expectCleanName(result);
    });

    test('ts bundle names to <base>.d.ts', async () => {
        const name = loadNamer('win32');

        const result = await name({bundle: makeBundle('ts', `${root}\\src\\context\\index.ts`, 'types')});

        expect(result).toBe('context/index.d.ts');
        expectCleanName(result);
    });

    test('other bundle types name to <target><ext>', async () => {
        const name = loadNamer('win32');

        const result = await name({bundle: makeBundle('css', `${root}\\src\\components\\emoji\\index.ts`)});

        expect(result).toBe('components/emoji/main.ts');
        expectCleanName(result);
    });

    test('forward-slash file paths on Windows are handled', async () => {
        const name = loadNamer('win32');

        const result = await name({bundle: makeBundle('js', 'C:/dev/mattermost/webapp/platform/shared/src/components/tooltip/index.ts')});

        expect(result).toBe('components/tooltip/index.main.js');
        expectCleanName(result);
    });

    test('drive letter case mismatch between cwd and entry path does not leak the drive or ..', async () => {
        const name = loadNamer('win32', 'c:\\dev\\mattermost\\webapp\\platform\\shared');

        const result = await name({bundle: makeBundle('js', `${root}\\src\\utils\\index.ts`)});

        expect(result).toBe('utils/index.main.js');
        expectCleanName(result);
    });

    test('regression: old posix-only expression produced a broken name for Windows paths', () => {
        // Documents the bug: path.posix cannot interpret backslash paths, so the old code escaped out of src.
        const oldRelativeDir = realPath.posix.relative(realPath.posix.resolve('/', './src'), realPath.win32.dirname(`${root}\\src\\utils\\index.ts`));
        expect(oldRelativeDir).not.toBe('utils');
    });

    test('no main entry returns null', async () => {
        const name = loadNamer('win32');

        expect(await name({bundle: makeBundle('js', null)})).toBeNull();
    });

    test('undefined main entry returns null', async () => {
        const name = loadNamer('win32');
        const bundle = {type: 'js', target: {name: 'main'}, getMainEntry: () => undefined};

        expect(await name({bundle})).toBeNull();
    });
});

describe('parcel-namer-shared on POSIX paths', () => {
    const root = CWD.posix;

    const cases: Array<[string, string, string, string]> = [

        // [bundle type, file path under root, target, expected]
        ['js', 'src/utils/index.ts', 'main', 'utils/index.main.js'],
        ['js', 'src/utils/index.ts', 'module', 'utils/index.module.js'],
        ['js', 'src/components/tooltip/x.tsx', 'main', 'components/tooltip/x.main.js'],
        ['js', 'src/index.ts', 'main', 'index.main.js'],
        ['ts', 'src/index.ts', 'types', 'index.d.ts'],
        ['ts', 'src/components/tooltip/index.ts', 'types', 'components/tooltip/index.d.ts'],
        ['css', 'src/components/emoji/index.ts', 'main', 'components/emoji/main.ts'],
        ['css', 'src/index.ts', 'main', 'main.ts'],
    ];

    test.each(cases)('AC2/AC3: %s bundle for %s (%s) -> %s, identical to old implementation', async (type, rel, target, expected) => {
        const name = loadNamer('posix');
        const bundle = makeBundle(type, `${root}/${rel}`, target);

        const result = await name({bundle});

        expect(result).toBe(expected);
        expect(result).toBe(await oldName(bundle));
        expectCleanName(result);
    });

    test('AC3: entry directly in src has no "./" or "/" prefix', async () => {
        const name = loadNamer('posix');

        const result = await name({bundle: makeBundle('js', `${root}/src/index.ts`)});

        expect(result).toBe('index.main.js');
        expect(result!.startsWith('./')).toBe(false);
        expect(result!.startsWith('/')).toBe(false);
    });

    test('AC2: entry outside src matches old implementation', async () => {
        const name = loadNamer('posix');
        const bundle = makeBundle('js', `${root}/other/index.ts`);

        expect(await name({bundle})).toBe(await oldName(bundle));
    });

    test('directory names containing dots are preserved', async () => {
        const name = loadNamer('posix');
        const bundle = makeBundle('js', `${root}/src/a.b/index.ts`);

        const result = await name({bundle});

        expect(result).toBe('a.b/index.main.js');
        expect(result).toBe(await oldName(bundle));
    });

    test('no main entry returns null', async () => {
        const name = loadNamer('posix');

        expect(await name({bundle: makeBundle('js', null)})).toBeNull();
    });
});

describe('parcel-namer-shared on the host platform', () => {
    test('real cwd and real path module produce a clean nested name', async () => {
        let name: NameFn | undefined;
        jest.isolateModules(() => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            name = require('./parcel-namer-shared').default[PARCEL_PLUGIN_CONFIG].name;
        });

        const filePath = realPath.join(process.cwd(), 'src', 'components', 'tooltip', 'index.ts');
        const result = await name!({bundle: makeBundle('js', filePath)});

        expect(result).toBe('components/tooltip/index.main.js');
        expectCleanName(result);
    });
});
