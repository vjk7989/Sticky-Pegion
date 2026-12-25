// H20: Two servers never roll a project's sprints twice: every change starts by locking the settings row, then the
// issues in id order, then the sprints, in one transaction; what is unfinished is judged on the row's current status.
import {expect, done, goFn, code, nl, order, count, SV} from './lib.mjs';

const S = 'store/sprints.go';
expect((/FROM wb_sprint_settings s JOIN wb_projects p ON p\.id = s\.project_id\s+WHERE s\.project_id = \$1 AND p\.delete_at = 0 FOR UPDATE OF s`/).test(goFn(S, 'lockSprintSettings')), 'lockSprintSettings: takes no row lock, or a deleted project');
const LOCK = 'lockSprintSettings(ctx, tx, projectID)';
const ROLL = 'rollSprintsTx(ctx, tx, set, loc, now)';
for (const name of ['RollSprints', 'SetSprintLength', 'DisableSprints']) {
    const b = goFn(S, name);
    expect(order(b, 's.db.BeginTx(', LOCK, ROLL, 'tx.Commit()') && count(b, /s\.db\./g) === 1 && count(b, /tx\.Commit\(\)/g) === 1 &&
        (b.search(/tx\.(Exec|Query)|querySprints|lockIssues/) < 0 || b.search(/tx\.(Exec|Query)|querySprints|lockIssues/) > b.indexOf(LOCK)), `${name}: does not lock the settings first`);
}
const src = code(nl(`${SV}/${S}`));
expect(count(src, /rollSprintsTx\(ctx, tx/g) === 3, 'the rollover runs outside the three locked functions');
const roll = goFn(S, 'rollSprintsTx');
expect(order(roll, 'closed_at = 0 ORDER BY number`', 'for open[0].EndAt <= now {', 'lockIssues(ctx, tx, `SELECT id FROM wb_issues WHERE `+moving+` ORDER BY id FOR UPDATE`',
    'UPDATE wb_sprints SET closed_at = $2 WHERE id = $1`, cur.ID, now)', 'UPDATE wb_issues SET sprint_id = $3, update_at = $4 WHERE `+moving', 'insertSprint(ctx, tx, set.ProjectID, next.Number+1, next.EndAt,') && !roll.includes('s.db'), 'rollSprintsTx: the locks are not issues then sprints, or an ended sprint is not closed');
// A scalar lookup is rechecked against the row's new status after a lock wait; an IN list becomes a join and is not.
expect(count(src, /\bunfinished\s*=/g) === 1 && src.includes("unfinished = `(SELECT category FROM wb_statuses WHERE id = status_id) NOT IN ('completed', 'canceled')`"), 'unfinished: is not a scalar lookup of the row\'s status');
expect((/moving := `[^`]*` \+ unfinished\n/).test(roll) && count(goFn(S, 'DisableSprints'), /\+unfinished\+/g) === 2 && count(src, /wb_statuses/g) === 1, 'unfinished issues are picked some other way');
done('H20 sprint roll locked');
