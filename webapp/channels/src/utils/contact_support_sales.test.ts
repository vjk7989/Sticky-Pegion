// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {LicenseLinks, PRODUCT_LINK_BASE} from './constants';
import {
    buildMMURL,
    buildZendeskSupportForm,
    getCloudContactSalesLink,
    getCloudSupportLink,
    ZendeskFormFieldIDs,
    ZendeskSupportForm,
} from './contact_support_sales';

// LTS AC4: buildMMURL drops utm_source/utm_medium when undefined/null and keeps
// the qk/qp/qw/qx base64 encoding; links sit on the placeholder base.

const b64 = (s: string) => Buffer.from(s).toString('base64');
const UNSET = undefined as unknown as string;
const NULL = null as unknown as string;
const BASE_URL = 'https://example.test/form/';
const PREFIX = `${BASE_URL}?qk=${b64('Ada')}&qp=${b64('Lovelace')}&qw=${b64('Acme Inc')}&qx=${b64('ada@acme.test')}`;

const build = (source: string, medium: string) =>
    buildMMURL(BASE_URL, 'Ada', 'Lovelace', 'Acme Inc', 'ada@acme.test', source, medium);

describe('utils/contact_support_sales buildMMURL', () => {
    test('keeps both utm params when set, source before medium', () => {
        expect(build('src', 'med')).toBe(`${PREFIX}&utm_source=src&utm_medium=med`);
    });

    test('omits both when undefined', () => {
        const url = build(UNSET, UNSET);
        expect(url).toBe(PREFIX);
        expect(url).not.toContain('utm_');
        expect(url).not.toContain('undefined');
    });

    test('omits both when null', () => {
        const url = build(NULL, NULL);
        expect(url).toBe(PREFIX);
        expect(url).not.toContain('null');
    });

    test('omits only source when source is unset', () => {
        expect(build(UNSET, 'med')).toBe(`${PREFIX}&utm_medium=med`);
        expect(build(NULL, 'med')).toBe(`${PREFIX}&utm_medium=med`);
    });

    test('omits only medium when medium is unset', () => {
        expect(build('src', UNSET)).toBe(`${PREFIX}&utm_source=src`);
        expect(build('src', NULL)).toBe(`${PREFIX}&utm_source=src`);
    });

    test('empty strings are kept as empty params (only null/undefined are dropped)', () => {
        expect(build('', '')).toBe(`${PREFIX}&utm_source=&utm_medium=`);
    });

    test('qk/qp/qw/qx are base64 of the raw values, in order', () => {
        const url = new URL(buildMMURL(BASE_URL, 'Zoë', 'O\'Neil', 'A&B=C', 'x+y@z.test', UNSET, UNSET));
        expect([...url.searchParams.keys()]).toEqual(['qk', 'qp', 'qw', 'qx']);
        expect(Buffer.from(url.searchParams.get('qk')!, 'base64').toString()).toBe('Zoë');
        expect(Buffer.from(url.searchParams.get('qp')!, 'base64').toString()).toBe('O\'Neil');
        expect(Buffer.from(url.searchParams.get('qw')!, 'base64').toString()).toBe('A&B=C');
        expect(url.search).toContain(`qx=${b64('x+y@z.test')}`);
    });

    test('empty name fields encode to empty values', () => {
        expect(buildMMURL(BASE_URL, '', '', '', '', UNSET, UNSET)).toBe(`${BASE_URL}?qk=&qp=&qw=&qx=`);
    });
});

describe('utils/contact_support_sales links use the placeholder base', () => {
    test('contact sales link builds on LicenseLinks.CONTACT_SALES', () => {
        expect(LicenseLinks.CONTACT_SALES).toBe(`${PRODUCT_LINK_BASE}/contact-sales/`);
        const url = getCloudContactSalesLink('A', 'B', 'C', 'd@e.test', 'src', 'med');
        expect(url.startsWith(`${PRODUCT_LINK_BASE}/contact-sales/?qk=`)).toBe(true);
        expect(url.endsWith('&utm_source=src&utm_medium=med')).toBe(true);
    });

    test('contact sales link without utm values has no utm params', () => {
        expect(getCloudContactSalesLink('A', 'B', 'C', 'd@e.test', UNSET, NULL)).not.toContain('utm_');
    });

    test('zendesk form maps support.mattermost.com to /support on the base', () => {
        const url = buildZendeskSupportForm(ZendeskSupportForm.SELF_HOSTED_SUPPORT_FORM, [
            {id: ZendeskFormFieldIDs.EMAIL, val: 'a@b.test'},
        ]);
        expect(url).toBe(`${PRODUCT_LINK_BASE}/support/hc/en-us/requests/new?ticket_form_id=${ZendeskSupportForm.SELF_HOSTED_SUPPORT_FORM}` +
            `&tf_${ZendeskFormFieldIDs.EMAIL}=a@b.test&tf_${ZendeskFormFieldIDs.SELF_HOSTED_ENVIRONMENT}=production`);
        expect(url).not.toContain('mattermost.com');
    });

    test('cloud support link is on the base and has no double slash after the host', () => {
        const url = getCloudSupportLink('a@b.test', 's', 'd', 'https://ws.test');
        expect(url.startsWith(`${PRODUCT_LINK_BASE}/support/hc/en-us/requests/new?`)).toBe(true);
        expect(url.slice('https://'.length).split('?')[0]).not.toContain('//');
    });
});
