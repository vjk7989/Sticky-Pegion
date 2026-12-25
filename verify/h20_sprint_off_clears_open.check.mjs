// H20: Turning sprints off closes the running sprint, deletes the one that has not started, and takes every unfinished
// issue out of its sprint; finished issues keep theirs as history.
import {expect, done, goFn, code, nl, order, SV} from './lib.mjs';

const b = goFn('store/sprints.go', 'DisableSprints').replace(/\s+/g, ' ');
const OPEN = 'project_id = $1 AND closed_at = 0 AND start_at > $2';
expect(order(b, 'rollSprintsTx(', 'lockIssues(', 'DELETE FROM wb_sprints', 'UPDATE wb_sprints', 'UPDATE wb_issues', 'DELETE FROM wb_sprint_settings WHERE project_id = $1`, projectID)', 'tx.Commit()'), 'DisableSprints: a step is missing or out of order');
expect(b.includes(`(sprint_id IN \`+projectSprintIDs+\` AND \`+unfinished+\` OR sprint_id IN (SELECT id FROM wb_sprints WHERE ${OPEN})) ORDER BY id FOR UPDATE\`, projectID, now)`), 'DisableSprints: not every issue that leaves is locked');
expect(b.includes(`DELETE FROM wb_sprints WHERE ${OPEN} RETURNING id)`) && b.includes('projectID, now).Scan(pq.Array(&deleted))'), 'DisableSprints: the sprint that has not started stays, or another goes');
expect(b.includes('`UPDATE wb_sprints SET closed_at = $2 WHERE project_id = $1 AND closed_at = 0`, projectID, now)'), 'DisableSprints: the running sprint stays open');
expect(b.includes("`UPDATE wb_issues SET sprint_id = '', update_at = $3 WHERE project_id = $1 AND (sprint_id = ANY($2) OR sprint_id IN `+projectSprintIDs+` AND `+unfinished+`)`, projectID, pq.Array(deleted), model.GetMillis())"), 'DisableSprints: an unfinished issue keeps a sprint, or a finished one loses it');
expect(code(nl(`${SV}/store/sprints.go`)).includes('projectSprintIDs  = `(SELECT id FROM wb_sprints WHERE project_id = $1)`'), 'projectSprintIDs: not every sprint of the project');
done('H20 sprint off clears open');
