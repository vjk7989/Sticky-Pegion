// H8: wb_hr_profiles keeps no copy of user identity; the people list reads names from core users.
import {expect, done, read} from './lib.mjs';

const sql = read('workbench/server/store/migrations/000007_contacts_hr.up.sql');
const m = (/CREATE TABLE wb_hr_profiles \(([^;]*)\);/).exec(sql);
expect(m, 'wb_hr_profiles table not found');
const cols = m ? m[1].split(',').map((c) => c.trim().split(/\s+/)[0].toLowerCase()) : [];
for (const bad of ['username', 'email', 'first_name', 'last_name', 'nickname', 'name', 'display_name', 'position']) {
    expect(!cols.includes(bad), `wb_hr_profiles copies user field ${bad}`);
}
expect(cols.includes('user_id'), 'wb_hr_profiles has no user_id reference');

const client = read('webapp/workbench/src/client.ts');
const fn = (/export async function listTeamUsers\([\s\S]*?\n\}/).exec(client);
expect(fn && fn[0].includes('`${hostBase()}/api/v4/users${query({in_team: teamId'), 'listTeamUsers does not read core /api/v4/users for the team');
expect((/api\.listTeamUsers\(teamId\)/).test(read('webapp/workbench/src/people_store.ts')), 'people store does not load users through listTeamUsers');
done('H8 no user copy');
