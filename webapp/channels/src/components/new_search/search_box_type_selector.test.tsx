// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {
    renderWithContext,
    screen,
} from 'tests/react_testing_utils';

import SearchBoxTypeSelector from './search_box_type_selector';

describe('components/new_search/SearchBoxTypeSelector', () => {
    const baseProps = {
        setSearchType: jest.fn(),
        searchType: 'messages',
    };

    test('should have the built-in type options', () => {
        renderWithContext(
            <SearchBoxTypeSelector {...baseProps}/>,
            {entities: {general: {config: {EnableFileAttachments: 'true', EnableFileSearch: 'true'}}}},
        );
        expect(screen.getByText('Files')).toBeInTheDocument();
        expect(screen.getByText('Messages')).toBeInTheDocument();
    });

    test('should not have the files option when file search is disabled', () => {
        renderWithContext(
            <SearchBoxTypeSelector {...baseProps}/>,
            {entities: {general: {config: {EnableFileAttachments: 'true', EnableFileSearch: 'false'}}}},
        );
        expect(screen.queryByText('Files')).not.toBeInTheDocument();
        expect(screen.getByText('Messages')).toBeInTheDocument();
    });

    test('should not have the files option when file attachments are disabled', () => {
        renderWithContext(
            <SearchBoxTypeSelector {...baseProps}/>,
            {entities: {general: {config: {EnableFileAttachments: 'false', EnableFileSearch: 'true'}}}},
        );
        expect(screen.queryByText('Files')).not.toBeInTheDocument();
        expect(screen.getByText('Messages')).toBeInTheDocument();
    });

    test('on option clicked should call the setSearchType', () => {
        renderWithContext(<SearchBoxTypeSelector {...baseProps}/>);
        screen.getByText('Messages').click();
        expect(baseProps.setSearchType).toHaveBeenCalledWith('messages');
    });

    test('should not have the plugin options without license', () => {
        renderWithContext(
            <SearchBoxTypeSelector {...baseProps}/>,
            {
                plugins: {components: {SearchButtons: [{component: (() => <pre>{'test'}</pre>) as React.ComponentType, pluginId: 'test-id'}]}},
                entities: {general: {license: {IsLicensed: 'false'}}},
            },
        );
        expect(screen.queryByText('test')).not.toBeInTheDocument();
    });

    test('should have the plugin options', () => {
        renderWithContext(
            <SearchBoxTypeSelector {...baseProps}/>,
            {
                plugins: {components: {SearchButtons: [{component: (() => <pre>{'test'}</pre>) as React.ComponentType, pluginId: 'test-id'}]}},
                entities: {general: {license: {IsLicensed: 'true'}}},
            },
        );
        expect(screen.getByText('test')).toBeInTheDocument();
    });

    test('on plugin option clicked should call the setSearchType', () => {
        renderWithContext(
            <SearchBoxTypeSelector {...baseProps}/>,
            {
                plugins: {components: {SearchButtons: [{component: (() => <pre>{'test'}</pre>) as React.ComponentType, pluginId: 'test-id'}]}},
                entities: {general: {license: {IsLicensed: 'true'}}},
            },
        );
        screen.getByText('test').click();
        expect(baseProps.setSearchType).toHaveBeenCalledWith('test-id');
    });

    test('should show prioritized plugin options before Messages and Files, without a keyword label', () => {
        renderWithContext(
            <SearchBoxTypeSelector {...baseProps}/>,
            {
                plugins: {
                    components: {
                        SearchButtons: [
                            {component: (() => <span>{'low'}</span>) as React.ComponentType, pluginId: 'low-id', priority: 0},
                            {component: (() => <span>{'mid'}</span>) as React.ComponentType, pluginId: 'mid-id', priority: 5},
                            {component: (() => <span>{'high'}</span>) as React.ComponentType, pluginId: 'high-id', priority: 10},
                        ],
                    },
                },
                entities: {general: {license: {IsLicensed: 'true'}, config: {EnableFileAttachments: 'true', EnableFileSearch: 'true'}}},
            },
        );

        const options = screen.getAllByRole('radio').map((option) => option.textContent);
        expect(options).toEqual(['high', 'mid', 'Messages', 'Files', 'low']);
        expect(screen.queryByText('Keyword:')).not.toBeInTheDocument();
    });
});

describe('SearchBoxTypeSelector accent text (3b.8.4)', () => {
    function colorsOf(el: Element): string[] {
        const out: string[] = [];
        for (const sheet of Array.from(document.styleSheets)) {
            for (const rule of Array.from(sheet.cssRules) as CSSStyleRule[]) {
                let matches = false;
                try {
                    matches = Boolean(rule.selectorText) && el.matches(rule.selectorText);
                } catch {
                    matches = false;
                }
                if (matches && rule.style.getPropertyValue('color')) {
                    out.push(rule.style.getPropertyValue('color').trim());
                }
            }
        }
        return out;
    }

    const state = {entities: {general: {config: {EnableFileAttachments: 'true', EnableFileSearch: 'true'}}}};

    test('selected tab text is var(--sp-link), the unselected one is not', () => {
        const props = {setSearchType: jest.fn(), searchType: 'messages'};
        renderWithContext(<SearchBoxTypeSelector {...props}/>, state);
        expect(colorsOf(screen.getByText('Messages'))).toContain('var(--sp-link)');
        expect(colorsOf(screen.getByText('Files'))).not.toContain('var(--sp-link)');
    });
});
