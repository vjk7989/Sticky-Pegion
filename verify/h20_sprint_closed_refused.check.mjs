// H20: An issue is only put in an open sprint of its own project; anything else is invalid("sprint"), and the sprint cannot close until the change is stored.
import {expect, done, goFn, goFiles, nl, order, uses, SV} from './lib.mjs';

const S = 'store/issues.go';
expect(order(goFn(S, 'checkSprint'), 'if sprintID == "" {\n\t\treturn nil\n',
    '`SELECT 1 FROM wb_sprints WHERE id = $1 AND project_id = $2 AND closed_at = 0 FOR SHARE`, sprintID, projectID)',
    'if errors.Is(err, sql.ErrNoRows) {\n\t\treturn invalid("sprint", ', 'return err'), 'checkSprint: takes a closed sprint or one of another project, or does not hold it open');
const patch = goFn(S, 'patchIssueTx');
expect(order(patch, 'if p.SprintID != nil && *p.SprintID != i.SprintID {', 'if err = checkSprint(ctx, tx, i.ProjectID, *p.SprintID); err != nil {\n\t\t\treturn nil, err\n', 'i.SprintID, sprintChanged = *p.SprintID, true', 'UPDATE wb_issues SET') &&
    (patch.match(/i\.SprintID,? (sprintChanged )?=/g) || []).length === 1, 'patchIssueTx: the sprint is changed without the check');
expect(order(goFn(S, 'CreateIssue'), 'i.SprintID = ""', 'INSERT INTO wb_issues') && !((/issueInsCols\s+= `([^`]*)`/).exec(nl(`${SV}/${S}`)) || ['', 'sprint_id'])[1].includes('sprint_id'), 'CreateIssue: a new issue takes a sprint unchecked');
expect(goFn('store/issue_bulk.go', 'BulkPatchIssues').includes('patchIssueTx(ctx, tx, id, patch)'), 'BulkPatchIssues: does not go through patchIssueTx');
expect(uses(goFiles(), /SET [^`]*\bsprint_id ?= ?/g) === `${S},store/sprints.go,store/sprints.go`, 'sprint_id is written somewhere else');
done('H20 sprint closed refused');
