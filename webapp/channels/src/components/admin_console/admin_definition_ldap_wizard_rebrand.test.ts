// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {ldapWizardAdminDefinition} from './admin_definition_ldap_wizard';

// WLIT-3 AC (3): LDAP wizard User Filters section subtitle is rebranded.
describe('ldapWizardAdminDefinition - rebrand', () => {
    const sections = ldapWizardAdminDefinition.sections!;

    test('sections are defined', () => {
        expect(ldapWizardAdminDefinition.sections).toBeDefined();
    });

    const findSection = (key: string) => sections.find((s) => s.key === key);

    test('User Filters section subtitle reads Sticky Pigeon', () => {
        const section = findSection('admin.authentication.ldap.dn_and_filters');
        expect(section).toBeDefined();
        expect(section!.title).toBe('User Filters');
        expect(section!.subtitle).toBe('Tell Sticky Pigeon how to identify your users within LDAP');
    });

    test('no section title or subtitle mentions Mattermost', () => {
        for (const section of sections) {
            expect(String(section.title ?? '')).not.toMatch(/Mattermost/i);
            expect(String(section.subtitle ?? '')).not.toMatch(/Mattermost/i);
        }
    });

    test('section keys are unchanged (only the text was rebranded)', () => {
        expect(findSection('admin.authentication.ldap.dn_and_filters')).toBeDefined();
        expect(findSection('admin.authentication.ldap.connection')).toBeDefined();
    });
});
