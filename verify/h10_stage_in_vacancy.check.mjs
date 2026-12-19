// H10: an application's stage must be a stage of its vacancy, and replacing a vacancy's
// stages refuses (ErrConflict) to drop a stage that still holds applications (ADR-124).
import {expect, done, read} from './lib.mjs';

const app = read('workbench/server/store/applications.go');
expect(app.includes('`SELECT 1 FROM wb_vacancy_stages WHERE id = $1 AND vacancy_id = $2 FOR SHARE`, a.StageID, a.VacancyID)'),
    'applications.go: the stage lookup does not filter by the application\'s vacancy_id');
const patch = (/type ApplicationPatch struct \{([^}]*)\}/).exec(app);
expect(patch, 'applications.go: ApplicationPatch not found');
expect(patch && !(/\b(VacancyID|CandidateID)\b/).test(patch[1]), 'applications.go: ApplicationPatch can change the vacancy or candidate');
for (const name of ['CreateApplication', 'PatchApplication']) {
    const fn = new RegExp(`func \\(s \\*Store\\) ${name}\\([\\s\\S]*?\\n\\}`).exec(app);
    const body = fn ? fn[0] : '';
    const lock = body.indexOf('lockApplicationRefs(ctx, tx, a)');
    const write = body.search(/(INSERT INTO|UPDATE) wb_applications/);
    expect(lock >= 0 && write >= 0 && lock < write, `applications.go: ${name} writes before checking the stage against the vacancy`);
}
for (const l of app.split('\n').filter((x) => x.includes('UPDATE wb_applications SET'))) {
    expect(!(/vacancy_id|candidate_id/).test(l), 'applications.go: an application UPDATE writes vacancy_id or candidate_id');
}

const vac = read('workbench/server/store/vacancies.go');
const fn = (/func \(s \*Store\) PutVacancy\([\s\S]*?\n\}/).exec(vac);
expect(fn, 'vacancies.go: PutVacancy not found');
const body = fn ? fn[0] : '';
const check = body.indexOf('stageHasApplications(ctx, tx, old.ID)');
const conflict = body.indexOf('if has {\n\t\t\treturn nil, fmt.Errorf("%w: stage has applications", ErrConflict)');
const del = body.indexOf('`DELETE FROM wb_vacancy_stages WHERE id = $1`, old.ID');
expect(check >= 0, 'PutVacancy does not check a removed stage for applications');
expect(conflict > check, 'PutVacancy does not return ErrConflict when a removed stage has applications');
expect(del > conflict, 'PutVacancy deletes a stage before the applications check');
expect(vac.includes('`SELECT 1 FROM wb_applications WHERE stage_id = $1 LIMIT 1`, stageID)'), 'stageHasApplications does not look up applications by stage_id');
done('H10 stage in vacancy');
