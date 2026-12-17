// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for 3b.8.10 (unlicensed discovery pages get no route) and
// 3b.8.11 (the locked "Manage User Settings" button is removed).
//
// Mocked children (only what the console shell needs to mount in jsdom):
// admin_sidebar (connected index, the router test renders the unconnected
// class directly), search_keyword_marking, announcement_bar, backstage_navbar,
// useAdminConfigSync, discard_changes_modal, global_classification_banner,
// modal_controller, system_notice, utils/admin_console_index, and
// schema_admin_settings, which renders a marker that says which definition
// item owns the routed schema and whether that item is a discovery item.

import fs from 'fs';
import path from 'path';

import {createMemoryHistory} from 'history';
import React from 'react';
import {Route} from 'react-router-dom';
import type {RouteComponentProps} from 'react-router-dom';

import type {ExperimentalSettings, PluginSettings} from '@mattermost/types/config';
import type {UserProfile} from '@mattermost/types/users';

import Permissions from 'mattermost-redux/constants/permissions';
import {RESOURCE_KEYS} from 'mattermost-redux/constants/permissions_sysconsole';

import {getShowManageUserSettings} from 'selectors/admin_console';

import AdminConsole from 'components/admin_console/admin_console';
import type {Props as ConsoleProps} from 'components/admin_console/admin_console';
import AdminDefinition from 'components/admin_console/admin_definition';
import AdminSidebar from 'components/admin_console/admin_sidebar/admin_sidebar';
import type {Props as OriginalSidebarProps} from 'components/admin_console/admin_sidebar/admin_sidebar';
import SystemUserDetail from 'components/admin_console/system_user_detail/system_user_detail';
import type {Params, Props as DetailProps} from 'components/admin_console/system_user_detail/system_user_detail';
import type {AdminDefinitionSubSection} from 'components/admin_console/types';

import type {MockIntl} from 'tests/helpers/intl-test-helper';
import {renderWithContext, screen, userEvent, waitFor, waitForElementToBeRemoved} from 'tests/react_testing_utils';
import {LicenseSkus} from 'utils/constants';
import {TestHelper} from 'utils/test_helper';

import type {GlobalState} from 'types/store';

jest.mock('utils/admin_console_index');
jest.mock('components/admin_console/admin_sidebar', () => () => null);
jest.mock('components/admin_console/search_keyword_marking', () => ({children}: {children: React.ReactNode}) => <>{children}</>);
jest.mock('components/announcement_bar', () => () => null);
jest.mock('components/backstage/components/backstage_navbar', () => () => null);
jest.mock('components/common/hooks/useAdminConfigSync', () => () => undefined);
jest.mock('components/discard_changes_modal', () => () => null);
jest.mock('components/global_classification_banner', () => () => null);
jest.mock('components/modal_controller', () => () => null);
jest.mock('components/system_notice', () => () => null);
jest.mock('components/admin_console/schema_admin_settings', () => ({schema}: {schema: object}) => {
    const info = mockSchemaInfo.get(schema);
    return (
        <div
            data-testid='schema'
            data-key={info?.key ?? 'unknown'}
            data-discovery={String(Boolean(info?.discovery))}
        />
    );
});

const mockSchemaInfo = new Map<object, {key: string; discovery: boolean}>();

type Definition = ConsoleProps['adminDefinition'];
type SidebarProps = Omit<OriginalSidebarProps, 'intl'>;

type Item = AdminDefinitionSubSection & {isDiscovery?: boolean};
type Entry = {key: string; item: Item};

const entries = (definition: Definition): Entry[] => Object.entries(definition).flatMap(([sectionKey, section]) =>
    Object.entries(section.subsections).map(([itemKey, item]) => ({key: `${sectionKey}.${itemKey}`, item: item as Item})));

const isBlocked = (item: Item) => Boolean(item.restrictedIndicator?.shouldDisplay());
const isDiscoveryEntry = ({key, item}: Entry) => isBlocked(item) || Boolean(item.isDiscovery) || key.endsWith('_feature_discovery');

for (const entry of entries(AdminDefinition)) {
    mockSchemaInfo.set(entry.item.schema, {key: entry.key, discovery: isDiscoveryEntry(entry)});
}

const allAccess: Record<string, boolean> = {};
Object.values(RESOURCE_KEYS).forEach((group) => {
    Object.values(group).forEach((value) => {
        allAccess[value as string] = true;
    });
});

type ConsoleArgs = {
    license: Record<string, string>;
    buildEnterpriseReady: boolean;
};

const unlicensed: ConsoleArgs = {license: {IsLicensed: 'false'}, buildEnterpriseReady: false};
const licensed: ConsoleArgs = {
    buildEnterpriseReady: true,
    license: {
        IsLicensed: 'true',
        SkuShortName: LicenseSkus.EnterpriseAdvanced,
        LDAP: 'true',
        LDAPGroups: 'true',
        SAML: 'true',
        OpenId: 'true',
        GoogleOAuth: 'true',
        Office365OAuth: 'true',
        DataRetention: 'true',
        Compliance: 'true',
        MessageExport: 'true',
        CustomTermsOfService: 'true',
        GuestAccounts: 'true',
        GuestAccountsPermissions: 'true',
        Announcement: 'true',
        MFA: 'true',
        Cluster: 'true',
        Metrics: 'true',
        Elasticsearch: 'true',
        CustomPermissionsSchemes: 'true',
        SharedChannels: 'true',
        RemoteClusterService: 'true',
        MobileSecurity: 'true',
    },
};

const config = {
    ExperimentalSettings: {RestrictSystemAdmin: false} as ExperimentalSettings,
    PluginSettings: {Enable: false, EnableUploads: false} as PluginSettings,
    FeatureFlags: {},
};
const consoleAccess = {read: {...allAccess}, write: {...allAccess}};
const cloud = {limits: {limitsLoaded: false, limits: {}}, errors: {}};

const checkArgs = (args: ConsoleArgs) => [config, {}, args.license, args.buildEnterpriseReady, consoleAccess, cloud, true] as const;

const evalCheck = (check: unknown, args: ConsoleArgs) => {
    if (typeof check === 'function') {
        return Boolean(check(...checkArgs(args)));
    }
    return Boolean(check);
};

// Items the router could reach (section and item not hidden), before the restrictedIndicator rule.
const reachable = (definition: Definition, args: ConsoleArgs): Entry[] => Object.entries(definition).flatMap(([sectionKey, section]) => {
    if (evalCheck(section.isHidden, args)) {
        return [];
    }
    return Object.entries(section.subsections).
        filter(([, item]) => !evalCheck(item.isHidden, args)).
        map(([itemKey, item]) => ({key: `${sectionKey}.${itemKey}`, item: item as Item}));
});

const roleNames = ['channel_user', 'team_user', 'system_user', 'channel_admin', 'team_admin', 'system_admin', 'system_user_manager', 'system_custom_group_admin', 'system_read_only_admin', 'system_manager', 'system_shared_channel_manager'];
const roles = Object.fromEntries(roleNames.map((name) => [name, {name}]));

function renderConsole(definition: Definition, url: string, args: ConsoleArgs) {
    const history = createMemoryHistory({initialEntries: [url]});
    const props = {
        adminDefinition: definition,
        config,
        environmentConfig: {},
        license: args.license,
        roles,
        actions: {
            getConfig: jest.fn(),
            getEnvironmentConfig: jest.fn(),
            loadRolesIfNeeded: jest.fn(),
            selectLhsItem: jest.fn(),
            selectTeam: jest.fn(),
            setAdminConsoleUsersManagementTableProperties: jest.fn(),
            setNavigationBlocked: jest.fn(),
            cancelNavigation: jest.fn(),
            confirmNavigation: jest.fn(),
            editRole: jest.fn(),
            patchConfig: jest.fn(),
        },
        buildEnterpriseReady: args.buildEnterpriseReady,
        consoleAccess,
        cloud,
        currentUserHasAnAdminRole: true,
        unauthorizedRoute: '/unauthorized',
        showNavigationPrompt: false,
        isCurrentUserSystemAdmin: true,
        team: undefined,
    } as unknown as ConsoleProps;

    const result = renderWithContext(
        <Route
            path='/admin_console'
            render={(routeProps: RouteComponentProps) => (
                <AdminConsole
                    {...props}
                    {...routeProps}
                />
            )}
        />,
        {}, {history},
    );
    return {history, ...result};
}

const routedPage = () => {
    const pages = screen.getAllByTestId('schema');
    expect(pages).toHaveLength(1);
    return {key: pages[0].getAttribute('data-key'), discovery: pages[0].getAttribute('data-discovery')};
};

const relative = (pathname: string) => pathname.replace(/^\/admin_console\/?/, '');

const allEntries = entries(AdminDefinition);
const discoveryEntries = allEntries.filter(isDiscoveryEntry);
const discoveryUrls = Array.from(new Set(discoveryEntries.map(({item}) => item.url)));
const realEntriesAt = (url: string, args: ConsoleArgs) => reachable(AdminDefinition, args).filter((entry) => entry.item.url === url && !isDiscoveryEntry(entry));

describe('3b.8.10 real admin definition', () => {
    test('sanity: discovery items exist, and every *_feature_discovery item is blocked and flagged isDiscovery', () => {
        const featureDiscovery = allEntries.filter(({key}) => key.endsWith('_feature_discovery'));
        expect(featureDiscovery.length).toBeGreaterThan(0);
        for (const {key, item} of featureDiscovery) {
            expect([key, isBlocked(item)]).toEqual([key, true]);
            expect([key, Boolean(item.isDiscovery)]).toEqual([key, true]);
        }

        // and nothing else is blocked: the blocked set is exactly the discovery set
        expect(allEntries.filter(({item}) => isBlocked(item)).map(({key}) => key).sort()).
            toEqual(featureDiscovery.map(({key}) => key).sort());
        expect(discoveryUrls).toEqual(expect.arrayContaining(['user_management/system_roles', 'user_management/groups']));
    });

    test('sanity: unlicensed, discovery items are reachable before the new rule (the rule is what removes them)', () => {
        const reachableKeys = reachable(AdminDefinition, unlicensed).map(({key}) => key);
        expect(reachableKeys).toEqual(expect.arrayContaining([
            'user_management.system_roles_feature_discovery',
            'user_management.groups_feature_discovery',
        ]));
    });

    describe('unlicensed (Team Edition, no license)', () => {
        test.each(discoveryUrls)('/admin_console/%s renders no discovery page and ends on a non-discovery page', (url) => {
            const {history} = renderConsole(AdminDefinition, `/admin_console/${url}`, unlicensed);

            const page = routedPage();
            expect(page.discovery).toBe('false');
            expect(page.key).not.toMatch(/_feature_discovery$/);

            const finalUrl = relative(history.location.pathname);
            const realHere = realEntriesAt(finalUrl, unlicensed);
            if (finalUrl === url) {
                // only allowed when a real, visible item serves this url
                expect(realHere.map(({key}) => key)).toContain(page.key);
            } else {
                expect(discoveryUrls.filter((u) => realEntriesAt(u, unlicensed).length === 0)).not.toContain(finalUrl);
            }
        });

        test('system_roles and groups specifically redirect away (no real item serves them unlicensed)', () => {
            for (const url of ['user_management/system_roles', 'user_management/groups']) {
                expect(realEntriesAt(url, unlicensed)).toEqual([]);
                const {history, unmount} = renderConsole(AdminDefinition, `/admin_console/${url}`, unlicensed);
                expect(history.location.pathname).not.toBe(`/admin_console/${url}`);
                expect(routedPage().discovery).toBe('false');
                unmount();
            }
        });

        test.each(['/admin_console', '/admin_console/', '/admin_console/does/not/exist'])('default redirect from %s lands on a non-discovery page', (start) => {
            const {history} = renderConsole(AdminDefinition, start, unlicensed);

            const finalUrl = relative(history.location.pathname);
            expect(finalUrl).not.toBe('');
            expect(finalUrl).not.toContain(':');
            const page = routedPage();
            expect(page.discovery).toBe('false');
            expect(discoveryEntries.map(({item}) => item.url).filter((u) => realEntriesAt(u, unlicensed).length === 0)).not.toContain(finalUrl);
        });
    });

    describe('licensed (Enterprise Advanced)', () => {
        const shared = discoveryUrls.filter((url) => realEntriesAt(url, licensed).length > 0);

        test('system_roles has a real licensed item sharing the discovery url', () => {
            expect(shared).toContain('user_management/system_roles');
        });

        test.each(shared)('/admin_console/%s routes the real page', (url) => {
            const {history} = renderConsole(AdminDefinition, `/admin_console/${url}`, licensed);

            expect(history.location.pathname).toBe(`/admin_console/${url}`);
            const page = routedPage();
            expect(page.discovery).toBe('false');
            expect(realEntriesAt(url, licensed).map(({key}) => key)).toContain(page.key);
        });

        test('licensed system_roles renders the SystemRoles item, not its discovery twin', () => {
            renderConsole(AdminDefinition, '/admin_console/user_management/system_roles', licensed);
            expect(routedPage().key).toBe('user_management.system_roles');
        });

        test('licensed default redirect lands on a non-discovery page', () => {
            const {history} = renderConsole(AdminDefinition, '/admin_console/does/not/exist', licensed);
            expect(relative(history.location.pathname)).not.toBe('');
            expect(routedPage().discovery).toBe('false');
        });
    });
});

describe('3b.8.10 sidebar parity on the real definition', () => {
    // Wrap every shouldDisplay so we can see which items each consumer skipped because of it.
    function instrument(definition: Definition, log: Set<string>): Definition {
        return Object.fromEntries(Object.entries(definition).map(([sectionKey, section]) => [sectionKey, {
            ...section,
            subsections: Object.fromEntries(Object.entries(section.subsections).map(([itemKey, item]) => {
                const indicator = item.restrictedIndicator;
                if (!indicator) {
                    return [itemKey, item];
                }
                return [itemKey, {
                    ...item,
                    restrictedIndicator: {
                        ...indicator,
                        shouldDisplay: () => {
                            const blocked = indicator.shouldDisplay();
                            if (blocked) {
                                log.add(`${sectionKey}.${itemKey}`);
                            }
                            return blocked;
                        },
                    },
                }];
            })),
        }])) as unknown as Definition;
    }

    const sidebarProps = (definition: Definition, args: ConsoleArgs): SidebarProps => ({
        license: args.license,
        config,
        adminDefinition: definition,
        buildEnterpriseReady: args.buildEnterpriseReady,
        navigationBlocked: false,
        siteName: 'edge',
        isCurrentUserSystemAdmin: true,
        plugins: {},
        onSearchChange: jest.fn(),
        actions: {getPlugins: jest.fn()},
        consoleAccess,
        cloud,
        showTaskList: false,
    } as unknown as SidebarProps);

    test.each([['unlicensed', unlicensed], ['licensed', licensed]] as const)('%s: items hidden by shouldDisplay in the sidebar equal items skipped by the router', (_name, args) => {
        const sidebarLog = new Set<string>();
        const sidebarDef = instrument(AdminDefinition, sidebarLog);
        const sidebar = renderWithContext(<AdminSidebar {...sidebarProps(sidebarDef, args)}/>, {}, {history: createMemoryHistory({initialEntries: ['/admin_console/about/license']})});
        sidebar.unmount();

        // instrumented items keep their schema objects, so the router marker still knows them
        const routerLog = new Set<string>();
        const routerDef = instrument(AdminDefinition, routerLog);
        renderConsole(routerDef, '/admin_console/about/license', args);

        const expected = reachable(AdminDefinition, args).filter(({item}) => isBlocked(item)).map(({key}) => key).sort();

        expect(Array.from(routerLog).sort()).toEqual(Array.from(sidebarLog).sort());
        expect(Array.from(routerLog).sort()).toEqual(expected);
        if (args === unlicensed) {
            expect(expected).toEqual(expect.arrayContaining([
                'user_management.system_roles_feature_discovery',
                'user_management.groups_feature_discovery',
            ]));
        }
    });
});

describe('3b.8.10 restrictedIndicator edge inputs (synthetic definition)', () => {
    const item = (url: string, id: string, extra: Record<string, unknown> = {}) => {
        const schema = {id, component: () => null};
        mockSchemaInfo.set(schema, {key: id, discovery: false});
        return {url, title: {id, defaultMessage: id}, schema, ...extra};
    };

    const definitionOf = (subsections: Record<string, unknown>) => ({
        section: {
            url: 'section',
            title: {id: 'section', defaultMessage: 'section'},
            isHidden: false,
            subsections,
        },
    } as unknown as Definition);

    const value = () => <span/>;

    test('type: a restrictedIndicator without shouldDisplay is rejected by the type', () => {
        const indicatorOnly: AdminDefinitionSubSection['restrictedIndicator'] = {
            value,

            // @ts-expect-error -- shouldDisplay is required on RestrictedIndicatorType
            shouldDisplay: undefined,
        };
        expect(indicatorOnly).toBeDefined();
    });

    test('a discovery item listed BEFORE the normal item is still never the default', () => {
        const {history} = renderConsole(definitionOf({
            blocked: item('blocked/page', 'Blocked', {restrictedIndicator: {value, shouldDisplay: () => true}}),
            normal: item('normal/page', 'Normal'),
        }), '/admin_console', unlicensed);

        expect(history.location.pathname).toBe('/admin_console/normal/page');
        expect(routedPage().key).toBe('Normal');
    });

    test('a blocked item that is also not disabled does not win over a later enabled item', () => {
        const {history} = renderConsole(definitionOf({
            blocked: item('blocked/page', 'Blocked', {isDisabled: false, restrictedIndicator: {value, shouldDisplay: () => true}}),
            disabled: item('disabled/page', 'Disabled', {isDisabled: true}),
            normal: item('normal/page', 'Normal'),
        }), '/admin_console/blocked/page', unlicensed);

        expect(history.location.pathname).toBe('/admin_console/normal/page');
    });

    test('shouldDisplay returning false routes', () => {
        const {history} = renderConsole(definitionOf({
            normal: item('normal/page', 'Normal'),
            open: item('open/page', 'Open', {restrictedIndicator: {value, shouldDisplay: () => false}}),
        }), '/admin_console/open/page', unlicensed);

        expect(history.location.pathname).toBe('/admin_console/open/page');
        expect(routedPage().key).toBe('Open');
    });

    test('shouldDisplay returning undefined (falsy, not false) routes', () => {
        const {history} = renderConsole(definitionOf({
            normal: item('normal/page', 'Normal'),
            open: item('open/page', 'Open', {restrictedIndicator: {value, shouldDisplay: () => undefined}}),
        }), '/admin_console/open/page', unlicensed);

        expect(history.location.pathname).toBe('/admin_console/open/page');
        expect(routedPage().key).toBe('Open');
    });

    test('restrictedIndicator explicitly undefined or null routes', () => {
        for (const restrictedIndicator of [undefined, null]) {
            const {history, unmount} = renderConsole(definitionOf({
                normal: item('normal/page', 'Normal'),
                open: item('open/page', 'Open', {restrictedIndicator}),
            }), '/admin_console/open/page', unlicensed);

            expect(history.location.pathname).toBe('/admin_console/open/page');
            expect(routedPage().key).toBe('Open');
            unmount();
        }
    });

    test('a hidden item is skipped before shouldDisplay is consulted', () => {
        const shouldDisplay = jest.fn(() => false);
        renderConsole(definitionOf({
            normal: item('normal/page', 'Normal'),
            hidden: item('hidden/page', 'Hidden', {isHidden: true, restrictedIndicator: {value, shouldDisplay}}),
        }), '/admin_console/hidden/page', unlicensed);

        expect(shouldDisplay).not.toHaveBeenCalled();
        expect(routedPage().key).toBe('Normal');
    });

    // Pre-existing: an empty defaultUrl (every item hidden or disabled) already loops the same way; the new rule adds "every item blocked" as one more way in.
    test.todo('FINDING: when every routable item is blocked, defaultUrl stays empty and <Redirect to="/admin_console/"> loops forever (Maximum update depth exceeded, admin_console.tsx:203)');

    test.todo('FINDING: a throwing restrictedIndicator.shouldDisplay crashes AdminConsole route rendering (admin_console.tsx:161, no guard), same class of crash as admin_sidebar.tsx:141/189');
});

// ---------------------------------------------------------------------------
// 3b.8.11
// ---------------------------------------------------------------------------

const srcDir = path.resolve(__dirname, '..', '..');

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== 'node_modules') {
                walk(full, out);
            }
        } else if ((/\.tsx?$/).test(entry.name) && full !== __filename) {
            out.push(full);
        }
    }
    return out;
}

const REMOVED_IDS = ['admin.user_item.manageSettings.disabled_tooltip', 'generic.enterprise_feature'];
const REMOVED_SYMBOLS = ['showLockedManageUserSettings', 'getShowLockedManageUserSettings'];
const REMOVED_TEXT = ['Please upgrade to Enterprise to manage user settings', 'Enterprise Feature'];

describe('3b.8.11 removed ids, selector and prop', () => {
    const files = walk(srcDir);

    test('the scan covers the source tree', () => {
        expect(files.length).toBeGreaterThan(1000);
        expect(files.some((f) => f.endsWith(path.join('system_user_detail', 'system_user_detail.tsx')))).toBe(true);
    });

    test.each([...REMOVED_IDS, ...REMOVED_SYMBOLS])('no ts/tsx file in src references %s', (needle) => {
        const hits = files.filter((f) => fs.readFileSync(f, 'utf8').includes(needle)).map((f) => path.relative(srcDir, f));
        expect(hits).toEqual([]);
    });

    test('en.json no longer has either removed id, and keeps the live button id', () => {
        const en = JSON.parse(fs.readFileSync(path.join(srcDir, 'i18n', 'en.json'), 'utf8'));
        for (const id of REMOVED_IDS) {
            expect(Object.prototype.hasOwnProperty.call(en, id)).toBe(false);
        }
        expect(en['admin.user_item.manageSettings']).toBeDefined();
    });

    test('the selectors module no longer exports the locked selector', () => {
        const selectors = require('selectors/admin_console');
        expect(selectors.getShowLockedManageUserSettings).toBeUndefined();
        expect(typeof selectors.getShowManageUserSettings).toBe('function');
    });
});

const skus: Array<[string, Record<string, string>]> = [
    ['no license', {IsLicensed: 'false'}],
    ['professional', {IsLicensed: 'true', SkuShortName: LicenseSkus.Professional}],
    ['enterprise', {IsLicensed: 'true', SkuShortName: LicenseSkus.Enterprise}],
    ['e20', {IsLicensed: 'true', SkuShortName: LicenseSkus.E20}],
    ['enterprise advanced', {IsLicensed: 'true', SkuShortName: LicenseSkus.EnterpriseAdvanced}],
    ['entry', {IsLicensed: 'true', SkuShortName: LicenseSkus.Entry}],
];
const enterpriseSkus = new Set(['enterprise', 'e20', 'enterprise advanced', 'entry']);

function selectorState(license: Record<string, string>, canWriteUsers: boolean): GlobalState {
    return {
        entities: {
            general: {license},
            users: {currentUserId: 'me', profiles: {me: {id: 'me', roles: 'edge_role'}}},
            roles: {roles: {edge_role: {name: 'edge_role', permissions: canWriteUsers ? [Permissions.SYSCONSOLE_WRITE_USERMANAGEMENT_USERS] : [Permissions.SYSCONSOLE_READ_USERMANAGEMENT_USERS]}}},
        },
    } as unknown as GlobalState;
}

describe('3b.8.11 getShowManageUserSettings matrix', () => {
    test.each(skus.flatMap(([name, license]) => [[name, license, true], [name, license, false]] as const))('%s, write permission %s', (name, license, canWrite) => {
        expect(getShowManageUserSettings(selectorState(license, canWrite))).toBe(canWrite && enterpriseSkus.has(name));
    });
});

describe('3b.8.11 SystemUserDetail across licence, permission and user type', () => {
    const currentUserId = 'current_user_id';
    const base = TestHelper.getUserMock({id: 'other_user_id', auth_service: '', delete_at: 0});
    const users: Array<[string, UserProfile]> = [
        ['other', base],
        ['self', {...base, id: currentUserId}],
        ['bot', {...base, id: 'bot_id', is_bot: true}],
        ['guest', {...base, id: 'guest_id', roles: 'system_guest'}],
        ['deactivated', {...base, id: 'gone_id', delete_at: 12345}],
    ];

    const detailProps = (user: UserProfile, showManageUserSettings: boolean): DetailProps => ({
        currentUserId,
        showManageUserSettings,
        mfaEnabled: false,
        maxFileSize: 1024 * 1024,
        ldapPictureAttributeSet: false,
        customProfileAttributeEnabled: false,
        customProfileAttributeFields: [],
        canEditAdminManaged: true,
        patchUser: jest.fn(),
        updateUserAuth: jest.fn(),
        updateUserMfa: jest.fn(),
        getUser: jest.fn().mockResolvedValue({data: user, error: null}),
        updateUserActive: jest.fn(),
        setNavigationBlocked: jest.fn(),
        addUserToTeam: jest.fn(),
        openModal: jest.fn(),
        getUserPreferences: jest.fn(),
        getCustomProfileAttributeFields: jest.fn().mockResolvedValue({data: []}),
        getCustomProfileAttributeValues: jest.fn().mockResolvedValue({data: {}}),
        saveCustomProfileAttribute: jest.fn().mockResolvedValue({data: {}}),
        uploadProfileImage: jest.fn().mockResolvedValue({data: true}),
        setDefaultProfileImage: jest.fn().mockResolvedValue({data: true}),
        intl: {formatMessage: jest.fn().mockImplementation(({defaultMessage}) => defaultMessage)} as MockIntl,
        ...({match: {params: {user_id: user.id}}} as RouteComponentProps<Params>),
    } as unknown as DetailProps);

    const waitForLoad = async () => {
        await waitForElementToBeRemoved(screen.queryAllByRole('status', {name: 'Loading Icon'}));
        await waitFor(() => expect(screen.queryByText('No teams found')).toBeInTheDocument());
    };

    const licences = skus.filter(([name]) => ['no license', 'professional', 'enterprise'].includes(name));
    const matrix = licences.flatMap(([licName, license]) => [true, false].flatMap((canWrite) =>
        users.map(([userType, user]) => [licName, canWrite, userType, license, user] as const)));

    test.each(matrix)('%s / write %s / %s user', async (licName, canWrite, _userType, license, user) => {
        const show = getShowManageUserSettings(selectorState(license, canWrite));
        expect(show).toBe(canWrite && licName === 'enterprise');

        const {container} = renderWithContext(<SystemUserDetail {...detailProps(user, show)}/>);
        await waitForLoad();

        expect(screen.queryAllByText('Manage User Settings')).toHaveLength(show ? 1 : 0);

        const manageButtons = Array.from(container.querySelectorAll('button')).filter((b) => b.textContent?.includes('Manage User Settings'));
        expect(manageButtons).toHaveLength(show ? 1 : 0);
        for (const button of manageButtons) {
            expect(button).not.toBeDisabled();
            expect(button).not.toHaveClass('disabled');
            expect(button.id).toBe('manageUserSettingsBtn');
        }
        expect(container.querySelector('.manageUserSettingsBtn.disabled')).not.toBeInTheDocument();
        expect(container.querySelector('.icon-key-variant')).not.toBeInTheDocument();
        for (const text of REMOVED_TEXT) {
            expect(screen.queryByText(text)).not.toBeInTheDocument();
        }
    });

    test('hovering the licensed button shows none of the removed tooltip text', async () => {
        renderWithContext(<SystemUserDetail {...detailProps(base, true)}/>);
        await waitForLoad();

        await userEvent.hover(screen.getByText('Manage User Settings'));

        for (const text of REMOVED_TEXT) {
            expect(screen.queryByText(text)).not.toBeInTheDocument();
        }
    });
});
