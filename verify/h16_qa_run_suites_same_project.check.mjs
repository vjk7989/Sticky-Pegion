// H16: the suites picked for a run must all belong to the run project.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const body = (src, head) => {
    const i = src.indexOf(head);
    if (i < 0) {
        return '';
    }
    const j = src.indexOf('\n}\n', i);
    return src.slice(i, j < 0 ? src.length : j);
};
const code = (s) => s.replace(/\/\/.*$/gm, '');

const b = body(nl('workbench/server/store/qa_runs.go'), 'func (s *Store) CreateTestRun(');
expect(b.includes('ids := slices.Compact(slices.Sorted(slices.Values(suiteIDs)))'), 'CreateTestRun: ids are not deduplicated');
expect(b.includes('`SELECT COUNT(*) FROM wb_test_suites WHERE project_id = $1 AND id = ANY($2)`,\n\t\t\trun.ProjectID, pq.Array(ids))'), 'CreateTestRun: suites are not counted within the project');
expect(b.includes('if found != len(ids) {\n\t\t\treturn nil, invalid("suite_ids",'), 'CreateTestRun: a foreign suite is not refused');
expect(b.includes('WHERE s.project_id = $3 AND ($4::boolean OR s.id = ANY($5))'), 'CreateTestRun: the snapshot is not scoped to the project');
expect(body(nl('workbench/server/api_qa_runs.go'), 'func (p *Plugin) handleCreateTestRun(').includes('&store.TestRun{ProjectID: proj.ID,'), 'handleCreateTestRun: the run is not in the checked project');
done('H16 run suites are from the run project');
