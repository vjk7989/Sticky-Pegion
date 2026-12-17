// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import nock from 'nock';
import React from 'react';

import type {PreviewModalContentData} from '@mattermost/types/cloud';

import {Client4} from 'mattermost-redux/client';

import * as cloudActions from 'actions/cloud';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import PreviewModalContent from './preview_modal_content';

// P4.1.6: the dead cloud-preview chain is gone; only PreviewModalContent,
// cloud_preview_modal.play_video and Client4.getCloudPreviewModalData stay.

const SRC_DIR = path.resolve(__dirname, '..', '..');
const COMPONENT_DIR = __dirname;
const EN_JSON = path.join(SRC_DIR, 'i18n', 'en.json');

const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.scss']);

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) {
            continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, out);
        } else if (CODE_EXT.has(path.extname(entry.name))) {
            out.push(full);
        }
    }
    return out;
}

// Built by concatenation so this file does not match its own scan.
const join = (...parts: string[]) => parts.join('');
const FORBIDDEN_TOKENS = [
    join('CloudPreview', 'ModalController'),
    join('cloud_preview', '_modal_controller'),
    join('PreviewModal', 'ContentController'),
    join('preview_modal', '_content_controller'),
    join('preview_modal', '_content_data'),
    join('useGetCloud', 'PreviewModalContent'),
    join('CloudPreview', 'AnnouncementBar'),
    join('cloud_preview', '_announcement_bar'),
    join('mattermost-cloud', '-preview-assets'),
    join('cloud-preview', '-modal-fab'),
    join('cloud-preview', '-fab'),
    join('getCloud', 'PreviewModalData'),
];

const readEnJson = (): Record<string, unknown> => JSON.parse(fs.readFileSync(EN_JSON, 'utf8'));

const baseContent: PreviewModalContentData = {
    skuLabel: {id: 'edge.sku', defaultMessage: 'ENTERPRISE'},
    title: {id: 'edge.title', defaultMessage: 'Edge Title'},
    subtitle: {id: 'edge.subtitle', defaultMessage: 'Edge subtitle'},
    videoUrl: 'https://example.com/clip.mp4',
    useCase: 'missionops',
};

describe('P4.1.6 cloud preview chain removed', () => {
    describe('AC1: no controller, hook, bar, data file or S3 asset URL remains', () => {
        test.each([
            'components/cloud_preview_modal/cloud_preview_modal_controller.tsx',
            'components/cloud_preview_modal/preview_modal_content_controller.tsx',
            'components/cloud_preview_modal/preview_modal_content_data.ts',
            'components/cloud_preview_modal/cloud_preview_modal.scss',
            'components/cloud_preview_modal/preview_modal_controller.scss',
            'components/announcement_bar/cloud_preview_announcement_bar',
            'hooks/useGetCloudPreviewModalContent.ts',
        ])('%s does not exist', (rel) => {
            expect(fs.existsSync(path.join(SRC_DIR, ...rel.split('/')))).toBe(false);
        });

        test('cloud_preview_modal directory keeps only the content component, its scss and its tests', () => {
            const files = fs.readdirSync(COMPONENT_DIR).sort();
            expect(files).toEqual([
                'cloud_preview_removed_edge.test.tsx',
                'preview_modal_content.scss',
                'preview_modal_content.test.tsx',
                'preview_modal_content.tsx',
            ]);
        });

        test.each([
            'components/cloud_preview_modal/cloud_preview_modal_controller',
            'components/cloud_preview_modal/preview_modal_content_controller',
            'components/cloud_preview_modal/preview_modal_content_data',
            'components/announcement_bar/cloud_preview_announcement_bar',
            'hooks/useGetCloudPreviewModalContent',
        ])('module %s cannot be resolved', (mod) => {
            expect(() => require.resolve(mod)).toThrow();
        });

        test('actions/cloud no longer exports the getCloudPreviewModalData thunk', () => {
            expect(Object.keys(cloudActions)).not.toContain('getCloudPreviewModalData');
            expect((cloudActions as Record<string, unknown>).getCloudPreviewModalData).toBeUndefined();
        });

        test('no source file under channels/src references a removed piece or the S3 asset host', () => {
            const thisFile = path.resolve(__filename);
            const hits: string[] = [];
            for (const file of walk(SRC_DIR)) {
                if (path.resolve(file) === thisFile) {
                    continue;
                }
                const text = fs.readFileSync(file, 'utf8');
                for (const token of FORBIDDEN_TOKENS) {
                    if (text.includes(token)) {
                        hits.push(`${path.relative(SRC_DIR, file).split(path.sep).join('/')}: ${token}`);
                    }
                }
            }
            expect(hits).toEqual([]);
        });

        test('the scan itself walks real files and would catch a token (guard against a vacuous pass)', () => {
            const files = walk(SRC_DIR);
            expect(files.length).toBeGreaterThan(1000);
            expect(files.some((f) => f.endsWith(path.join('cloud_preview_modal', 'preview_modal_content.tsx')))).toBe(true);
        });
    });

    describe('AC2: kept pieces still work', () => {
        afterEach(() => {
            nock.cleanAll();
        });

        test('Client4.getCloudPreviewModalData is still a function', () => {
            expect(typeof Client4.getCloudPreviewModalData).toBe('function');
        });

        test('Client4.getCloudPreviewModalData GETs /cloud/preview/modal_data and returns the payload', async () => {
            Client4.setUrl('http://localhost:8065');
            const payload = [{...baseContent}];
            const scope = nock(Client4.getBaseRoute()).
                get('/cloud/preview/modal_data').
                reply(200, payload);

            const result = await Client4.getCloudPreviewModalData();

            expect(result).toEqual(payload);
            expect(scope.isDone()).toBe(true);
        });

        test('Client4.getCloudPreviewModalData rejects on a server error', async () => {
            Client4.setUrl('http://localhost:8065');
            nock(Client4.getBaseRoute()).
                get('/cloud/preview/modal_data').
                reply(500, {message: 'boom'});

            await expect(Client4.getCloudPreviewModalData()).rejects.toBeTruthy();
        });

        test('PreviewModalContent renders with the type from @mattermost/types/cloud', () => {
            renderWithContext(<PreviewModalContent content={baseContent}/>);

            expect(screen.getByText('Edge Title')).toBeInTheDocument();
            expect(screen.getByText('Edge subtitle')).toBeInTheDocument();
            expect(screen.getByTestId('video-element')).toBeInTheDocument();
            expect(screen.getByLabelText('Play video')).toBeInTheDocument();
        });

        test('PreviewModalContent with empty videoUrl renders text and no media or play button', () => {
            renderWithContext(<PreviewModalContent content={{...baseContent, videoUrl: ''}}/>);

            expect(screen.getByText('Edge Title')).toBeInTheDocument();
            expect(screen.queryByTestId('video-element')).not.toBeInTheDocument();
            expect(screen.queryByLabelText('Play video')).not.toBeInTheDocument();
        });

        test('PreviewModalContent with an empty sku label and no poster does not crash', () => {
            const content: PreviewModalContentData = {
                ...baseContent,
                skuLabel: {id: 'edge.sku.empty', defaultMessage: ''},
                videoPoster: undefined,
            };

            const {container} = renderWithContext(<PreviewModalContent content={content}/>);

            expect(container.querySelector('.preview-modal-content__title')).toHaveTextContent('Edge Title');
            expect(container.querySelector('.preview-modal-content__sku-label')).not.toBeInTheDocument();
        });

        test('PreviewModalContent with an mp4 URL that has a query string is not treated as video (endsWith boundary)', () => {
            renderWithContext(<PreviewModalContent content={{...baseContent, videoUrl: 'https://example.com/clip.mp4?x=1'}}/>);

            expect(screen.queryByTestId('video-element')).not.toBeInTheDocument();
        });

        test('PreviewModalContent never points at the removed Mattermost S3 asset host by itself', () => {
            const {container} = renderWithContext(<PreviewModalContent content={baseContent}/>);

            expect(container.innerHTML).not.toContain(join('mattermost-cloud', '-preview-assets'));
        });
    });

    describe('AC4: en.json keeps only cloud_preview_modal.play_video', () => {
        test('the only cloud_preview_modal.* id is play_video', () => {
            const ids = Object.keys(readEnJson()).filter((id) => id.startsWith('cloud_preview_modal.'));
            expect(ids).toEqual(['cloud_preview_modal.play_video']);
        });

        test('no id contains cloud_preview_modal under any other prefix', () => {
            const ids = Object.keys(readEnJson()).filter((id) => id.includes('cloud_preview_modal'));
            expect(ids).toEqual(['cloud_preview_modal.play_video']);
        });

        test('play_video entry keeps its defaultMessage and a non-empty description', () => {
            const entry = readEnJson()['cloud_preview_modal.play_video'] as {defaultMessage?: string; description?: string};
            expect(entry).toBeDefined();
            expect(entry.defaultMessage).toBe('Play video');
            expect(typeof entry.description).toBe('string');
            expect(entry.description!.trim().length).toBeGreaterThan(0);
        });

        test('every message id used by preview_modal_content.tsx exists in en.json', () => {
            const source = fs.readFileSync(path.join(COMPONENT_DIR, 'preview_modal_content.tsx'), 'utf8');
            const used = Array.from(source.matchAll(/\bid[:=]\s*\{?\s*['"]([^'"]+)['"]/g)).map((m) => m[1]);
            const en = readEnJson();

            expect(used.length).toBeGreaterThan(0);
            expect(used.filter((id) => !(id in en))).toEqual([]);
        });

        test('en.json still parses after the bulk removal', () => {
            expect(() => readEnJson()).not.toThrow();
        });
    });
});
