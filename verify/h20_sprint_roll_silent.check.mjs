// H20: A rollover has no author, so it writes no activity, notice or GitHub push; browsers get only sprints_changed with the project id.
import {expect, done, goFn, goFiles, order, count} from './lib.mjs';

const files = goFiles().filter(([f]) => ['sprint_tick.go', 'store/sprints.go', 'api_sprints.go'].includes(f));
expect(files.length === 3, `found ${files.length} sprint files, not 3`);
for (const [f, s] of files) {
    const hit = (/ghPush\w*|p\.github|[Aa]dd\w*Activit\w*|record\w*Activity|wb_activity|wb_inbox|InboxItem|publishToUser|notify\w*\(|PublishWebSocketEvent|issue_updated/).exec(s);
    expect(!hit, `${f}: a rollover tells people or GitHub: ${hit && hit[0]}`);
    expect(count(s, /publishToTeam\(/g) === (f === 'api_sprints.go' ? 1 : 0), `${f}: sends another event`);
}
expect(goFn('api_sprints.go', 'publishSprintsChanged').includes('p.publishToTeam("sprints_changed", proj.TeamID, map[string]any{"project_id": proj.ID})'), 'sprints_changed carries more than the project id');
expect(order(goFn('sprint_tick.go', 'rollProjectSprints'), 'RollSprints(ctx, proj.ID, now)', 'if err != nil {', 'return\n', 'if rolled {\n\t\tp.publishSprintsChanged(proj)\n\t}\n'), 'rollProjectSprints: announces a rollover that did not happen');
expect(count(files.map(([, s]) => s).join(''), /p\.issues\.|p\.issueBulk|patchIssueTx|\.PatchIssue/g) === 0, 'the rollover edits issues through the path that announces them');
done('H20 sprint roll silent');
