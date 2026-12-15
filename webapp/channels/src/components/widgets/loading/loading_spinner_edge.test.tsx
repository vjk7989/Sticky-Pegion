// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import type {SpinnerSize} from '@mattermost/compass-ui/components/spinner';

import LoadingImagePreview from 'components/loading_image_preview';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import LoadingSpinner from './loading_spinner';

jest.unmock('react-intl');

type Size = React.ComponentProps<typeof LoadingSpinner>['size'];

// Every member of the compass-ui SpinnerSize union plus the added '48'.
const RING_SIZES: SpinnerSize[] = ['10', '12', '16', '20'];
const PIGEON_SIZES: Array<SpinnerSize | '48'> = ['24', '28', '32', '48'];

function expectPigeon(container: HTMLElement, px: string) {
    const status = screen.getByRole('status', {name: 'Loading Icon'});
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(status).toHaveClass('PigeonLoader');
    expect(status).toHaveClass('spinner');
    expect(status.querySelector('svg.sp-pigeon')).toHaveAttribute('width', px);
    expect(status.querySelector('svg.sp-pigeon')).toHaveAttribute('height', px);
    expect(container.querySelector('.fa-spinner')).not.toBeInTheDocument();
}

function expectRing(container: HTMLElement) {
    const status = screen.getByRole('status', {name: 'Loading Icon'});
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(status).toHaveClass('spinner');
    expect(status).not.toHaveClass('PigeonLoader');
    expect(container.querySelector('svg')).not.toBeInTheDocument();
    expect(container.querySelector('.fa-spinner')).not.toBeInTheDocument();
}

describe('components/widgets/loading/LoadingSpinner edge cases', () => {
    describe('size boundaries', () => {
        test.each(RING_SIZES)('size %s keeps the compass ring at that size', (size) => {
            const {container} = renderWithContext(<LoadingSpinner size={size}/>);

            expectRing(container);
            expect(screen.getByRole('status')).toHaveStyle({width: `${size}px`, height: `${size}px`});
        });

        test.each(PIGEON_SIZES)('size %s renders the pigeon at that size', (size) => {
            const {container} = renderWithContext(<LoadingSpinner size={size}/>);

            expectPigeon(container, size);
        });

        test('20 is the last ring size and 24 the first pigeon size', () => {
            const {container, rerender} = renderWithContext(<LoadingSpinner size='20'/>);
            expectRing(container);

            rerender(<LoadingSpinner size='24'/>);
            expectPigeon(container, '24');
        });

        test('default size (16) gives the ring', () => {
            const {container} = renderWithContext(<LoadingSpinner/>);

            expectRing(container);
            expect(screen.getByRole('status')).toHaveStyle({width: '16px', height: '16px'});
        });

        test('explicit undefined size gives the ring', () => {
            const {container} = renderWithContext(<LoadingSpinner size={undefined}/>);

            expectRing(container);
            expect(screen.getByRole('status')).toHaveStyle({width: '16px', height: '16px'});
        });

        test.each(['abc', '', ' ', '-48', 'NaN', '23.9'])('unexpected runtime size %j does not crash and falls back to the ring', (size) => {
            const {container} = renderWithContext(<LoadingSpinner size={size as Size}/>);

            expectRing(container);
            expect(screen.getByTestId('loadingSpinner')).toBeInTheDocument();
        });

        test('numeric-looking unexpected sizes at or above 24 render the pigeon', () => {
            const {container} = renderWithContext(<LoadingSpinner size={'64' as Size}/>);

            expectPigeon(container, '64');
        });
    });

    describe('legacy', () => {
        test.each(PIGEON_SIZES)('legacy wins over pigeon size %s', (size) => {
            const {container} = renderWithContext(
                <LoadingSpinner
                    legacy={true}
                    size={size}
                />,
            );

            expect(screen.getByTitle('Loading Icon')).toHaveClass('fa fa-spinner fa-fw fa-pulse spinner');
            expect(container.querySelector('.PigeonLoader')).not.toBeInTheDocument();
            expect(container.querySelector('svg')).not.toBeInTheDocument();
            expect(screen.queryByRole('status')).not.toBeInTheDocument();
        });

        test('legacy wins over a ring size', () => {
            renderWithContext(
                <LoadingSpinner
                    legacy={true}
                    size='12'
                />,
            );

            expect(screen.getByTitle('Loading Icon')).toHaveClass('fa-spinner');
            expect(screen.queryByRole('status')).not.toBeInTheDocument();
        });
    });

    describe('wrapper', () => {
        test.each(['16', '24', '48'] as Size[])('size %s keeps id, test id, style and with-text class', (size) => {
            renderWithContext(
                <LoadingSpinner
                    size={size}
                    text='Working'
                    style={{marginTop: '3px'}}
                />,
            );

            const wrapper = screen.getByTestId('loadingSpinner');
            expect(wrapper).toHaveAttribute('id', 'loadingSpinner');
            expect(wrapper).toHaveClass('LoadingSpinner', 'with-text');
            expect(wrapper).toHaveStyle({marginTop: '3px'});
            expect(wrapper).not.toHaveAttribute('role');
            expect(screen.getByText('Working')).toBeVisible();
            expect(screen.getAllByRole('status')).toHaveLength(1);
        });

        test('pigeon status does not contain a nested status', () => {
            renderWithContext(<LoadingSpinner size='48'/>);

            const status = screen.getByRole('status');
            expect(status.querySelector('[role="status"]')).not.toBeInTheDocument();
        });
    });

    describe('localized accessible status', () => {
        test.each(['16', '24', '48'] as Size[])('size %s uses the translated label', (size) => {
            renderWithContext(
                <LoadingSpinner size={size}/>,
                {},
                {intlMessages: {'generic_icons.loading': 'Chargement'}},
            );

            expect(screen.getAllByRole('status')).toHaveLength(1);
            expect(screen.getByRole('status', {name: 'Chargement'})).toBeInTheDocument();
            expect(screen.queryByRole('status', {name: 'Loading Icon'})).not.toBeInTheDocument();
        });
    });
});

describe('callers passing 24 and up', () => {
    test('LoadingImagePreview size 24 (file_preview_modal) shows the pigeon inside view-image__loading', () => {
        const {container} = renderWithContext(
            <LoadingImagePreview
                size='24'
                progress={40}
                loading='Loading'
            />,
        );

        expect(container.querySelector('.view-image__loading .PigeonLoader.spinner svg')).toHaveAttribute('width', '24');
        expect(screen.getAllByRole('status')).toHaveLength(1);
        expect(screen.getByText('Loading 40%')).toBeInTheDocument();
    });

    test('LoadingImagePreview default size keeps the ring', () => {
        const {container} = renderWithContext(<LoadingImagePreview/>);

        expect(container.querySelector('.PigeonLoader')).not.toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveClass('spinner');
    });
});

// --- SCSS: no `.spinner` rule may distort the pigeon wrapper ---

const SRC_ROOT = path.resolve(__dirname, '../../..');

function listScssFiles(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (entry.name === 'node_modules') {
            continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            listScssFiles(full, out);
        } else if (entry.name.endsWith('.scss')) {
            out.push(full);
        }
    }
    return out;
}

type Rule = {file: string; selector: string; decls: string};

function stripComments(scss: string) {
    return scss.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

// Minimal SCSS block walker: joins nested selectors (handling `&` and comma lists)
// and records each block's own declarations, without its nested blocks.
function parseRules(file: string): Rule[] {
    const src = stripComments(fs.readFileSync(file, 'utf8'));
    const rules: Rule[] = [];
    const stack: Array<{selectors: string[]; decls: string}> = [];
    let buf = '';

    const join = (parents: string[], own: string) => {
        const ownList = own.split(',').map((s) => s.trim()).filter(Boolean);
        if (!parents.length) {
            return ownList;
        }
        const result: string[] = [];
        for (const p of parents) {
            for (const o of ownList) {
                result.push(o.includes('&') ? o.replace(/&/g, p) : `${p} ${o}`);
            }
        }
        return result;
    };

    for (const ch of src) {
        if (ch === '{') {
            const head = buf.trim();
            const parents = stack.length ? stack[stack.length - 1].selectors : [];
            const selectors = head.startsWith('@') ? parents : join(parents, head);
            stack.push({selectors, decls: ''});
            buf = '';
        } else if (ch === '}') {
            const top = stack.pop();
            if (top) {
                top.decls += buf;
                for (const selector of top.selectors) {
                    rules.push({file: path.relative(SRC_ROOT, file).replace(/\\/g, '/'), selector, decls: top.decls});
                }
            }
            buf = '';
        } else if (ch === ';') {
            if (stack.length) {
                stack[stack.length - 1].decls += buf + ';';
            }
            buf = '';
        } else {
            buf += ch;
        }
    }
    return rules;
}

// True when the last compound selector (the element the rule styles) carries `.spinner`.
function targetsSpinner(selector: string) {
    const compounds = selector.split(/\s+|>|\+|~/).filter(Boolean);
    const last = compounds[compounds.length - 1] || '';
    return (/\.spinner(?![\w-])/).test(last.replace(/:not\([^)]*\)/g, (m) => m.replace(/\.spinner/g, '')));
}

function scopedToFa(selector: string) {
    const compounds = selector.split(/\s+|>|\+|~/).filter(Boolean);
    const last = (compounds[compounds.length - 1] || '').replace(/:not\([^)]*\)/g, '');
    return (/\.fa(?![\w-])/).test(last);
}

describe('SCSS rules targeting .spinner', () => {
    const spinnerRules = listScssFiles(SRC_ROOT).
        flatMap(parseRules).
        filter((r) => targetsSpinner(r.selector) && !scopedToFa(r.selector));

    test('the scan finds the known .spinner rules (guards against a broken parser)', () => {
        const files = new Set(spinnerRules.map((r) => r.file));
        expect(files).toContain('sass/widgets/loading/_loading-spinner.scss');
        expect(files).toContain('sass/components/_files.scss');
    });

    test('no unscoped .spinner rule applies animation, transform, border or fa styles', () => {
        const offenders = spinnerRules.filter((r) =>
            (/(^|[;\s])(animation(-name)?|transform|border(-[a-z-]+)?|font-family|content)\s*:/).test(r.decls),
        ).map((r) => `${r.file}: ${r.selector} { ${r.decls.trim()} }`);

        expect(offenders).toEqual([]);
    });

    test('fixed width/height on .spinner appears only where LoadingSpinner is not rendered', () => {
        const sized = spinnerRules.
            filter((r) => (/(^|[;\s])(width|height)\s*:/).test(r.decls)).
            map((r) => `${r.file}: ${r.selector}`);

        // `.file-preview .spinner` (32x32, absolutely centred) predates the pigeon.
        expect(sized).toEqual(['sass/components/_files.scss: .file-preview .spinner']);

        // Neither file-preview component renders LoadingSpinner, so the rule never hits the pigeon.
        for (const f of ['components/file_preview/file_preview.tsx', 'components/file_preview/file_progress_preview.tsx']) {
            const source = fs.readFileSync(path.join(SRC_ROOT, f), 'utf8');
            expect(source).not.toMatch(/LoadingSpinner|LoadingScreen|LoadingImagePreview/);
        }
    });
});
