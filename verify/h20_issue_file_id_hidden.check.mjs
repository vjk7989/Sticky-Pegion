// H20: The stored file's id never leaves the server: it is not in the JSON of an issue file, in an answer or an event.
import {expect, done, goFiles, goFn, code, nl, count, uses, SV, W} from './lib.mjs';

const S = 'store/issue_files.go';
expect((/type IssueFile struct \{[^}]*\n\tFileInfoID string `json:"-"`\n/).test(nl(`${SV}/${S}`)), 'IssueFile: FileInfoID is sent in JSON');
expect(!(/func \(\w+ \*?IssueFile\) MarshalJSON/).test(goFiles().map(([, s]) => s).join('\n')), 'IssueFile: has its own JSON form');
const F = 'api_issue_files.go';
const api = code(nl(`${SV}/${F}`));
// The three known uses: read the bytes, store the row, and a server log line when the row fails.
expect(count(api, /FileInfoID/g) === 2 && api.includes('p.blobs.Get(f.FileInfoID)') && api.includes('FileInfoID: infoID,'), `${F}: FileInfoID goes somewhere else`);
expect(count(api, /\binfoID\b/g) === 3 && api.includes('p.API.LogWarn("workbench: issue file row failed, blob orphaned", "file_info_id", infoID,'), `${F}: the id of the stored bytes goes somewhere else`);
expect(count(api, /writeJSON\(/g) === 2 && goFn(F, 'handleListIssueFiles').includes('writeJSON(w, http.StatusOK, files)') && goFn(F, 'handleUploadIssueFile').includes('writeJSON(w, http.StatusCreated, f)'), `${F}: answers with something other than IssueFile`);
expect(uses(goFiles(), /json:"file_info_id/g) === '', 'a struct sends file_info_id');
for (const f of ['types.ts', 'client.ts', 'components/issue_files.tsx']) {
    expect(!(/file_info_id/).test(nl(`${W}/${f}`)), `${f}: knows file_info_id`);
}
done('H20 issue file id hidden');
