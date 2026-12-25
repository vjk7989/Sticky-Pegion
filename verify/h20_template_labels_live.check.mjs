// H20: An issue template only ever shows labels that still exist, and only takes labels of its project's team.
import {expect, done, goFn, goFiles, code, nl, order, count, uses, SV} from './lib.mjs';

const S = 'store/issue_templates.go';
const src = code(nl(`${SV}/${S}`));
const sel = ((/const issueTemplateSelect = `([^`]*)`/).exec(src) || ['', ''])[1];
expect(sel.includes('ARRAY(SELECT l.id FROM wb_labels l WHERE l.id = ANY(t.label_ids) ORDER BY l.id)') && count(sel, /label_ids/g) === 1, 'issueTemplateSelect: gives labels that may be deleted');
for (const name of ['ListIssueTemplates', 'GetIssueTemplate', 'PatchIssueTemplate']) {
    expect(goFn(S, name).includes('issueTemplateSelect+`'), `${name}: does not read through issueTemplateSelect`);
}
// The table is read by that select and the count, and written by one insert, update and delete.
expect(count(src, /FROM wb_issue_templates/g) === 3 && src.includes('SELECT COUNT(*) FROM wb_issue_templates') && src.includes('DELETE FROM wb_issue_templates') &&
    uses(goFiles(), /(FROM|JOIN|INTO|UPDATE) wb_issue_templates/g) === Array(5).fill(S).join(','), 'templates are read or written some other way');
const CHECK = 'checkMeta(ctx, tx, t.ProjectID, "", "", t.LabelIDs); err != nil {\n';
expect(order(goFn(S, 'CreateIssueTemplate'), CHECK, 'INSERT INTO wb_issue_templates'), 'create: the labels are not checked before the write');
expect(order(goFn(S, 'PatchIssueTemplate'), 'if p.LabelIDs != nil {\n\t\tt.LabelIDs = *p.LabelIDs\n', `if p.LabelIDs != nil {\n\t\tif err = ${CHECK}\t\t\treturn nil, err\n`, 'UPDATE wb_issue_templates'), 'patch: new labels are not checked before the write');
expect(order(goFn('store/issues.go', 'checkMeta'), 'FROM wb_labels l JOIN wb_projects p ON p.team_id = l.team_id WHERE p.id = $1 AND l.id = ANY($2)', 'if n != len(labels) {\n\t\treturn invalid('), 'checkMeta: a deleted label or one of another team is taken');
done('H20 template labels live');
