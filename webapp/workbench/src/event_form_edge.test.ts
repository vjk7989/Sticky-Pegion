// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {buildRrule, builtRrule, diff, makeModel, parseRrule, readRange, validate} from './event_form';
import type {Form, FormInput, Model} from './event_form';
import type {Calendar, CalendarEvent} from './types';

const NY = 'America/New_York';
const HOUR = 3600000;
const utc = (y: number, m: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s);

const cal = (id: string): Calendar => ({id, team_id: 't', owner_id: '', name: id, color: '#fff', created_by: 'u', create_at: 1, update_at: 1});
const CALS = [cal('c1')];

const ev = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id: 'e1', calendar_id: 'c1', team_id: 't', title: 'Standup', description: 'daily', location: 'Room 1', start_at: utc(2027, 2, 10, 14), end_at: utc(2027, 2, 10, 15), all_day: false, tz: NY, rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

const create = (initial: FormInput['initial'], tz = NY): Model => makeModel({tz, calendars: CALS, initial});
const edit = (e: CalendarEvent, tz = NY): Model => makeModel({tz, calendars: CALS, initial: {event: e, occStart: e.start_at}});

// The patch an edit of `e` would send after applying `change` to the form shown on open.
const patchOf = (e: CalendarEvent, change: Partial<Form>, tz = NY) => {
    const model = edit(e, tz);
    return diff({...model.form, ...change}, model.form, e, tz, model);
};

const validForm = (over: Partial<Form> = {}): Form => ({...create({start: utc(2027, 2, 10, 14), end: utc(2027, 2, 10, 15)}).form, title: 'x', ...over});
const errorsOf = (over: Partial<Form> = {}, tz = NY) => validate(validForm(over), tz, true, false);

describe('RRULE round trip with the server canonical form', () => {
    test.each([
        'FREQ=DAILY',
        'FREQ=DAILY;INTERVAL=2',
        'FREQ=WEEKLY;BYDAY=MO',
        'FREQ=WEEKLY;BYDAY=SU',
        'FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,WE,FR;COUNT=10',
        'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU',
        'FREQ=MONTHLY',
        'FREQ=MONTHLY;COUNT=1',
        'FREQ=MONTHLY;INTERVAL=99;COUNT=730',
        'FREQ=DAILY;UNTIL=20271231T235959Z',
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;UNTIL=20270101T000000Z',
        'FREQ=MONTHLY;UNTIL=20280229T120000Z',
    ])('%s', (s) => {
        const parsed = parseRrule(s);
        expect(parsed).toBeDefined();
        expect(buildRrule(parsed!.rule, parsed!.untilMs)).toBe(s);
    });

    test('a weekly rule without BYDAY (the server stores it as FREQ=WEEKLY) builds back unchanged', () => {
        const parsed = parseRrule('FREQ=WEEKLY');
        expect(parsed).toBeDefined();

        // The server accepts and keeps "FREQ=WEEKLY"; "FREQ=WEEKLY;BYDAY=" would be a 400 (bad BYDAY value).
        expect(buildRrule(parsed!.rule, parsed!.untilMs)).toBe('FREQ=WEEKLY');
    });

    test.each([
        ['FREQ=DAILY;INTERVAL=1', 'FREQ=DAILY'],
        ['FREQ=WEEKLY;BYDAY=SU,FR,MO', 'FREQ=WEEKLY;BYDAY=MO,FR,SU'],
        ['COUNT=3;BYDAY=WE;FREQ=WEEKLY', 'FREQ=WEEKLY;BYDAY=WE;COUNT=3'],
        ['UNTIL=20270301T000000Z;INTERVAL=5;FREQ=MONTHLY', 'FREQ=MONTHLY;INTERVAL=5;UNTIL=20270301T000000Z'],
    ])('non-canonical %s builds the canonical %s', (input, canonical) => {
        const parsed = parseRrule(input)!;
        expect(buildRrule(parsed.rule, parsed.untilMs)).toBe(canonical);
    });

    test('UNTIL is written as YYYYMMDDTHHMMSSZ with milliseconds dropped', () => {
        expect(buildRrule({freq: 'DAILY', interval: 1, weekdays: [], ends: 'until', count: 1}, utc(2027, 1, 2, 3, 4, 5) + 678)).toBe('FREQ=DAILY;UNTIL=20270102T030405Z');
    });

    test('BYDAY is not written for daily or monthly even when weekdays are set', () => {
        expect(buildRrule({freq: 'DAILY', interval: 1, weekdays: [0, 2], ends: 'never', count: 1})).toBe('FREQ=DAILY');
        expect(buildRrule({freq: 'MONTHLY', interval: 1, weekdays: [0], ends: 'never', count: 1})).toBe('FREQ=MONTHLY');
    });
});

describe('unsupported rules are rejected', () => {
    test.each([
        ['empty', ''],
        ['lowercase', 'freq=daily'],
        ['lowercase value', 'FREQ=daily'],
        ['BYDAY on DAILY', 'FREQ=DAILY;BYDAY=MO'],
        ['BYDAY on MONTHLY', 'FREQ=MONTHLY;BYDAY=MO'],
        ['RRULE: prefix', 'RRULE:FREQ=DAILY'],
        ['YEARLY', 'FREQ=YEARLY'],
        ['BYMONTHDAY', 'FREQ=MONTHLY;BYMONTHDAY=1'],
        ['COUNT and UNTIL', 'FREQ=DAILY;COUNT=2;UNTIL=20270101T000000Z'],
        ['INTERVAL=0', 'FREQ=DAILY;INTERVAL=0'],
        ['INTERVAL=100', 'FREQ=DAILY;INTERVAL=100'],
        ['COUNT=0', 'FREQ=DAILY;COUNT=0'],
        ['COUNT=731', 'FREQ=DAILY;COUNT=731'],
        ['negative INTERVAL', 'FREQ=DAILY;INTERVAL=-1'],
        ['date-only UNTIL', 'FREQ=DAILY;UNTIL=20270101'],
        ['UNTIL without Z', 'FREQ=DAILY;UNTIL=20270101T000000'],
        ['impossible UNTIL date', 'FREQ=DAILY;UNTIL=20270230T000000Z'],
        ['no FREQ', 'INTERVAL=2'],
        ['duplicate key', 'FREQ=DAILY;FREQ=DAILY'],
        ['trailing semicolon', 'FREQ=DAILY;'],
        ['empty BYDAY', 'FREQ=WEEKLY;BYDAY='],
        ['empty BYDAY item', 'FREQ=WEEKLY;BYDAY=MO,,TU'],
        ['positional BYDAY', 'FREQ=WEEKLY;BYDAY=1MO'],
        ['duplicate BYDAY', 'FREQ=WEEKLY;BYDAY=MO,MO'],
        ['part without =', 'FREQ=DAILY;COUNT'],
        ['double =', 'FREQ=DAILY;COUNT=2=3'],
    ])('%s', (_name, s) => {
        expect(parseRrule(s)).toBeUndefined();
    });

    test('a rule longer than the server limit of 256 bytes is rejected', () => {
        const head = 'FREQ=DAILY;INTERVAL=';
        const s = head + '0'.repeat(257 - head.length - 1) + '2';
        expect(s.length).toBe(257);
        expect(parseRrule(s)).toBeUndefined();
    });

    test('an unsupported rule on an event is kept as text', () => {
        const m = edit(ev({rrule: 'FREQ=YEARLY'}));
        expect(m.unsupported).toBe('FREQ=YEARLY');
        expect(m.form.repeat).toBe('none');
    });
});

describe('weekly BYDAY default', () => {
    test('the start weekday is taken in the zone: Sunday 23:30 in New York (Monday in UTC) defaults to SU', () => {
        const start = utc(2027, 2, 15, 4, 30); // Sun 2027-02-14 23:30 EST
        const m = create({start, end: start + HOUR});
        expect(m.form.startDate).toBe('2027-02-14');
        expect(m.form.weekdays).toEqual([6]);
        expect(builtRrule({...m.form, repeat: 'WEEKLY'}, NY)).toBe('FREQ=WEEKLY;BYDAY=SU');
    });

    test('an event stored with a weekly rule without BYDAY shows the start weekday in the zone', () => {
        const m = edit(ev({start_at: utc(2027, 2, 15, 4, 30), end_at: utc(2027, 2, 15, 5, 30), rrule: 'FREQ=WEEKLY'}));
        expect(m.form.repeat).toBe('WEEKLY');
        expect(m.form.weekdays).toEqual([6]);
    });
});

describe('UNTIL', () => {
    test('the last second of the chosen date in New York on the spring-forward day', () => {
        const f = {...validForm(), repeat: 'DAILY' as const, ends: 'until' as const, untilDate: '2027-03-14'};
        expect(builtRrule(f, NY)).toBe('FREQ=DAILY;UNTIL=20270315T035959Z'); // 23:59:59 EDT
    });

    test('the last second of the chosen date in New York on the fall-back day', () => {
        const f = {...validForm(), repeat: 'DAILY' as const, ends: 'until' as const, untilDate: '2027-11-07'};
        expect(builtRrule(f, NY)).toBe('FREQ=DAILY;UNTIL=20271108T045959Z'); // 23:59:59 EST
    });

    test('all-day UNTIL is the last second of the date in UTC, whatever the zone', () => {
        const f = {...validForm({allDay: true}), repeat: 'DAILY' as const, ends: 'until' as const, untilDate: '2027-03-14'};
        expect(builtRrule(f, NY)).toBe('FREQ=DAILY;UNTIL=20270314T235959Z');
        expect(builtRrule(f, 'Pacific/Kiritimati')).toBe('FREQ=DAILY;UNTIL=20270314T235959Z');
    });

    test('an UNTIL date before the start date is a validation error; the start date itself is allowed', () => {
        expect(errorsOf({repeat: 'DAILY', ends: 'until', startDate: '2027-02-10', endDate: '2027-02-10', untilDate: '2027-02-09'}).repeat).toBe('The repeat must end on or after the start date.');
        expect(errorsOf({repeat: 'DAILY', ends: 'until', startDate: '2027-02-10', endDate: '2027-02-10', untilDate: '2027-02-10'}).repeat).toBeUndefined();
    });

    test('an empty or impossible UNTIL date is an error', () => {
        expect(errorsOf({repeat: 'DAILY', ends: 'until', untilDate: ''}).repeat).toBe('Enter a valid end date for the repeat.');
        expect(errorsOf({repeat: 'DAILY', ends: 'until', untilDate: '2027-02-30'}).repeat).toBe('Enter a valid end date for the repeat.');
    });

    test('an existing UNTIL is kept to the second while its date is unchanged, also after changing the date and back', () => {
        const e = ev({rrule: 'FREQ=DAILY;UNTIL=20270320T150000Z'});
        const m = edit(e);
        expect(m.form.untilDate).toBe('2027-03-20');
        const f = {...m.form, interval: 2};
        expect(builtRrule(f, NY, m.untilOrig)).toBe('FREQ=DAILY;INTERVAL=2;UNTIL=20270320T150000Z');
        expect(builtRrule({...f, untilDate: '2027-03-21'}, NY, m.untilOrig)).toBe('FREQ=DAILY;INTERVAL=2;UNTIL=20270322T035959Z');
        expect(builtRrule({...f, untilDate: '2027-03-20'}, NY, m.untilOrig)).toBe('FREQ=DAILY;INTERVAL=2;UNTIL=20270320T150000Z');
    });

    test('an existing UNTIL whose instant is the next UTC day shows the date in the zone', () => {
        const m = edit(ev({rrule: 'FREQ=DAILY;UNTIL=20270321T035959Z'})); // 2027-03-20 23:59:59 EDT
        expect(m.form.untilDate).toBe('2027-03-20');
    });
});

describe('all-day ranges', () => {
    const allDay = (startDate: string, endDate: string) => readRange({...validForm(), allDay: true, startDate, endDate}, NY);

    test('an end date equal to the start date ends one day later (exclusive)', () => {
        expect(allDay('2027-02-10', '2027-02-10')).toEqual({start: utc(2027, 2, 10), end: utc(2027, 2, 11)});
    });

    test('an end date before the start date is invalid', () => {
        expect(allDay('2027-02-10', '2027-02-09')).toBe('The end date must not be before the start date.');
    });

    test('ranges across a month, a leap day and a year boundary', () => {
        expect(allDay('2027-01-31', '2027-02-01')).toEqual({start: utc(2027, 1, 31), end: utc(2027, 2, 2)});
        expect(allDay('2028-02-28', '2028-02-29')).toEqual({start: utc(2028, 2, 28), end: utc(2028, 3, 1)});
        expect(allDay('2027-12-31', '2028-01-01')).toEqual({start: utc(2027, 12, 31), end: utc(2028, 1, 2)});
    });

    test('an impossible date is an error', () => {
        expect(allDay('2027-02-29', '2027-02-29')).toBe('Enter a valid start and end date.');
    });

    test('switching all-day on and off keeps the dates and the original times', () => {
        const m = create({start: utc(2027, 2, 10, 14), end: utc(2027, 2, 10, 15)});
        const on = {...m.form, allDay: true};
        expect(readRange(on, NY)).toEqual({start: utc(2027, 2, 10), end: utc(2027, 2, 11)});
        const off = {...on, allDay: false};
        expect(off.startTime).toBe('09:00');
        expect(off.endTime).toBe('10:00');
        expect(readRange(off, NY)).toEqual({start: utc(2027, 2, 10, 14), end: utc(2027, 2, 10, 15)});
    });

    test('an all-day event switched to timed gets a valid default range on the same dates', () => {
        const e = ev({all_day: true, start_at: utc(2027, 2, 10), end_at: utc(2027, 2, 13)});
        const m = edit(e);
        expect(m.form.startDate).toBe('2027-02-10');
        expect(m.form.endDate).toBe('2027-02-12');
        const p = patchOf(e, {allDay: false});
        expect(p.all_day).toBe(false);
        expect(p.start_at).toBe(utc(2027, 2, 10, 14)); // 09:00 EST
        expect(p.end_at).toBe(utc(2027, 2, 12, 15)); // 10:00 EST
    });

    test('a stored all-day event is shown by its UTC dates even in a zone west of UTC', () => {
        const m = edit(ev({all_day: true, start_at: utc(2027, 1, 1), end_at: utc(2027, 1, 2)}), 'Pacific/Honolulu');
        expect(m.form.startDate).toBe('2027-01-01');
        expect(m.form.endDate).toBe('2027-01-01');
    });
});

describe('timed ranges', () => {
    const timed = (startDate: string, startTime: string, endDate: string, endTime: string) => readRange({...validForm(), allDay: false, startDate, startTime, endDate, endTime}, NY);

    test('a start in the spring-forward gap moves forward', () => {
        const r = timed('2027-03-14', '02:30', '2027-03-14', '04:00');
        expect(r).toEqual({start: utc(2027, 3, 14, 7, 30), end: utc(2027, 3, 14, 8)});
    });

    test('an ambiguous fall-back start takes the earlier instant', () => {
        const r = timed('2027-11-07', '01:30', '2027-11-07', '03:00');
        expect(r).toEqual({start: utc(2027, 11, 7, 5, 30), end: utc(2027, 11, 7, 8)});
    });

    test('an end equal to the start is invalid, one minute later is valid', () => {
        expect(timed('2027-02-10', '09:00', '2027-02-10', '09:00')).toBe('The end must be after the start.');
        expect(timed('2027-02-10', '09:00', '2027-02-10', '09:01')).toEqual({start: utc(2027, 2, 10, 14), end: utc(2027, 2, 10, 14, 1)});
    });

    test('23:30 to 00:30 is invalid on the same date and one hour on the next date', () => {
        expect(timed('2027-02-10', '23:30', '2027-02-10', '00:30')).toBe('The end must be after the start.');
        expect(timed('2027-02-10', '23:30', '2027-02-11', '00:30')).toEqual({start: utc(2027, 2, 11, 4, 30), end: utc(2027, 2, 11, 5, 30)});
    });

    test('a gap end and a gap start on the same wall time are not equal instants after the move', () => {
        // 02:00 and 02:30 both move forward by one hour, so their order is kept.
        const r = timed('2027-03-14', '02:00', '2027-03-14', '02:30');
        expect(r).toEqual({start: utc(2027, 3, 14, 7), end: utc(2027, 3, 14, 7, 30)});
    });

    test.each(['24:00', '12:60', '9:00', ''])('the time %p is invalid', (t) => {
        expect(timed('2027-02-10', t, '2027-02-10', '23:00')).toBe('Enter a valid start and end time.');
    });

    test('an event longer than the server limit of 366 days is invalid on the client', () => {
        expect(errorsOf({startDate: '2027-01-01', startTime: '09:00', endDate: '2028-01-01', endTime: '09:00'}).time).toBeUndefined(); // 365 days
        expect(errorsOf({allDay: true, startDate: '2027-01-01', endDate: '2028-01-01'}).time).toBeUndefined(); // 366 days, the limit
        expect(errorsOf({allDay: true, startDate: '2027-01-01', endDate: '2028-01-02'}).time).toBeDefined(); // 367 days
    });
});

describe('diff', () => {
    test('no changes give an empty patch', () => {
        expect(patchOf(ev({participant_ids: ['a', 'b'], rrule: 'FREQ=WEEKLY;BYDAY=MO,WE'}), {})).toEqual({});
    });

    test('only the participant order changing gives an empty patch', () => {
        expect(patchOf(ev({participant_ids: ['a', 'b', 'c']}), {participants: [{id: 'c', label: 'c'}, {id: 'a', label: 'a'}, {id: 'b', label: 'b'}]})).toEqual({});
    });

    test('a participant set change sends the full list', () => {
        expect(patchOf(ev({participant_ids: ['a', 'b']}), {participants: [{id: 'b', label: 'b'}]})).toEqual({participant_ids: ['b']});
        expect(patchOf(ev({participant_ids: ['a']}), {participants: []})).toEqual({participant_ids: []});
    });

    test('a title changed only by surrounding whitespace is not a change; an inner change is sent trimmed', () => {
        expect(patchOf(ev(), {title: '  Standup\t'})).toEqual({});
        expect(patchOf(ev(), {title: ' Stand up '})).toEqual({title: 'Stand up'});
    });

    test('an event with seconds and no edits gives no patch', () => {
        const e = ev({start_at: utc(2027, 2, 10, 14, 0, 30) + 250, end_at: utc(2027, 2, 10, 15, 0, 59)});
        expect(patchOf(e, {})).toEqual({});
    });

    test('a set rule changed to none sends an empty rrule', () => {
        expect(patchOf(ev({rrule: 'FREQ=DAILY;COUNT=5'}), {repeat: 'none'})).toEqual({rrule: ''});
    });

    test('a hidden control changing gives no patch', () => {
        // weekdays while the rule is daily, count while it ends never, the until date while it ends after N
        expect(patchOf(ev({rrule: 'FREQ=DAILY'}), {weekdays: [0, 1, 2]})).toEqual({});
        expect(patchOf(ev({rrule: 'FREQ=DAILY'}), {count: 9})).toEqual({});
        expect(patchOf(ev({rrule: 'FREQ=DAILY;COUNT=3'}), {untilDate: '2027-12-31'})).toEqual({});
        expect(patchOf(ev(), {interval: 5, weekdays: [3]})).toEqual({});
    });

    test('a weekly rule with the same days in another order gives no patch', () => {
        expect(patchOf(ev({rrule: 'FREQ=WEEKLY;BYDAY=MO,WE'}), {weekdays: [2, 0]})).toEqual({});
    });

    test('an unsupported rule is never sent, even when the repeat fields change', () => {
        expect(patchOf(ev({rrule: 'FREQ=YEARLY'}), {repeat: 'DAILY', title: 'New'})).toEqual({title: 'New'});
    });

    test('a description or location cleared to empty is sent as an empty string', () => {
        expect(patchOf(ev(), {description: '', location: ''})).toEqual({description: '', location: ''});
    });

    test('a time change to an invalid range sends no times', () => {
        const p = patchOf(ev(), {endTime: '08:00'});
        expect(p.start_at).toBeUndefined();
        expect(p.end_at).toBeUndefined();
    });

    test('changing only the start time of a timed event sends both instants and no all_day', () => {
        expect(patchOf(ev(), {startTime: '08:30'})).toEqual({start_at: utc(2027, 2, 10, 13, 30), end_at: utc(2027, 2, 10, 15)});
    });

    test('changing hidden times of an all-day event is not a change', () => {
        expect(patchOf(ev({all_day: true, start_at: utc(2027, 2, 10), end_at: utc(2027, 2, 11)}), {startTime: '13:00', endTime: '14:00'})).toEqual({});
    });
});

describe('validate', () => {
    test('title 200 runes is valid, 201 is not; emoji count as one', () => {
        expect(errorsOf({title: '😀'.repeat(200)}).title).toBeUndefined();
        expect(errorsOf({title: '😀'.repeat(201)}).title).toBe('Title must be at most 200 characters.');
        expect(errorsOf({title: 'a'.repeat(200)}).title).toBeUndefined();
        expect(errorsOf({title: 'a'.repeat(201)}).title).toBeDefined();
    });

    test('the title limit counts the trimmed title', () => {
        expect(errorsOf({title: ` ${'a'.repeat(200)} `}).title).toBeUndefined();
    });

    test('location 200 and 201', () => {
        expect(errorsOf({location: '😀'.repeat(200)}).location).toBeUndefined();
        expect(errorsOf({location: 'a'.repeat(201)}).location).toBe('Location must be at most 200 characters.');
    });

    test('description 4000 and 4001', () => {
        expect(errorsOf({description: '😀'.repeat(4000)}).description).toBeUndefined();
        expect(errorsOf({description: 'a'.repeat(4001)}).description).toBe('Description must be at most 4000 characters.');
    });

    test('an empty or whitespace-only title is required', () => {
        expect(errorsOf({title: ''}).title).toBe('Title is required.');
        expect(errorsOf({title: ' \t\n '}).title).toBe('Title is required.');
    });

    test('a valid form has no errors', () => {
        expect(errorsOf()).toEqual({});
    });

    test('no calendar is an error', () => {
        expect(validate(validForm(), NY, false, false).calendar).toBeDefined();
    });

    test('Every 1 and 99 are valid; 0, 100 and fractions are not', () => {
        expect(errorsOf({repeat: 'DAILY', interval: 1}).repeat).toBeUndefined();
        expect(errorsOf({repeat: 'DAILY', interval: 99}).repeat).toBeUndefined();
        expect(errorsOf({repeat: 'DAILY', interval: 0}).repeat).toBe('Repeat interval must be 1 to 99.');
        expect(errorsOf({repeat: 'DAILY', interval: 100}).repeat).toBe('Repeat interval must be 1 to 99.');
        expect(errorsOf({repeat: 'DAILY', interval: 1.5}).repeat).toBeDefined();
        expect(errorsOf({repeat: 'DAILY', interval: NaN}).repeat).toBeDefined();
    });

    test('After 1 and 730 are valid; 0 and 731 are not', () => {
        expect(errorsOf({repeat: 'DAILY', ends: 'count', count: 1}).repeat).toBeUndefined();
        expect(errorsOf({repeat: 'DAILY', ends: 'count', count: 730}).repeat).toBeUndefined();
        expect(errorsOf({repeat: 'DAILY', ends: 'count', count: 0}).repeat).toBe('The number of repeats must be 1 to 730.');
        expect(errorsOf({repeat: 'DAILY', ends: 'count', count: 731}).repeat).toBe('The number of repeats must be 1 to 730.');
    });

    test('a weekly rule needs at least one weekday', () => {
        expect(errorsOf({repeat: 'WEEKLY', weekdays: []}).repeat).toBe('Pick at least one weekday.');
    });

    test('repeat fields are not validated when the rule is kept as an unsupported text', () => {
        expect(validate(validForm({repeat: 'DAILY', interval: 0}), NY, true, true).repeat).toBeUndefined();
    });

    test('validate enforces the 50-participant maximum: 50 is fine, 51 is an error', () => {
        const some = (n: number) => Array.from({length: n}, (_, i) => ({id: `u${i}`, label: `u${i}`}));
        expect(errorsOf({participants: some(50)})).toEqual({});
        expect(errorsOf({participants: some(51)})).toEqual({participants: 'At most 50 participants.'});
    });
});

describe('makeModel', () => {
    test('create with no calendars has an empty calendar id', () => {
        expect(makeModel({tz: NY, calendars: [], initial: {start: utc(2027, 2, 10, 14), end: utc(2027, 2, 10, 15)}}).form.calendarId).toBe('');
    });

    test('create keeps an initial calendar id that is not in the list', () => {
        expect(create({start: utc(2027, 2, 10, 14), end: utc(2027, 2, 10, 15), calendarId: 'gone'}).form.calendarId).toBe('gone');
    });

    test('a zero-length all-day event shows its start date as the end date', () => {
        const m = edit(ev({all_day: true, start_at: utc(2027, 2, 10), end_at: utc(2027, 2, 10)}));
        expect(m.form.endDate).toBe('2027-02-10');
    });

    test('an event ending at local midnight shows the next date and 00:00', () => {
        const m = edit(ev({start_at: utc(2027, 2, 11, 4), end_at: utc(2027, 2, 11, 5)})); // 23:00-00:00 EST
        expect(m.form.startDate).toBe('2027-02-10');
        expect(m.form.endDate).toBe('2027-02-11');
        expect(m.form.endTime).toBe('00:00');
        expect(readRange(m.form, NY)).toEqual({start: utc(2027, 2, 11, 4), end: utc(2027, 2, 11, 5)});
    });
});
