// H20: Every new Tracker request body is decoded strictly (size capped, unknown fields and trailing data refused)
// before the store is reached, and an uploaded file is read only up to the server's limit.
import {expect, done, goFn, goFiles, order, count} from './lib.mjs';

const files = Object.fromEntries(goFiles());
const DECODE = /if !decodeBody\(w, r, &body, true\) \{\n\t\treturn\n\t\}/g;
const want = {
    'api_issue_comments.go': {handleCreateIssueComment: 'CreateIssueComment(', handlePatchIssueComment: 'PatchIssueComment('},
    'api_issue_blocks.go': {handleAddIssueBlock: 'AddIssueBlock('},
    'api_issue_bulk.go': {handleBulkIssues: 'BulkPatchIssues('},
    'api_tracker_views.go': {handleCreateIssueTemplate: 'CreateIssueTemplate(', handlePatchIssueTemplate: 'PatchIssueTemplate(', handleCreateTrackerView: 'CreateTrackerView('},
    'api_sprints.go': {handleEnableSprints: 'EnableSprints(', handlePatchSprints: 'SetSprintLength('},
    'api_issue_files.go': {},
};
for (const [f, handlers] of Object.entries(want)) {
    const s = files[f];
    const names = Object.keys(handlers);
    expect(count(s, DECODE) === names.length && count(s, /decodeBody/g) === names.length, `${f}: not ${names.length} strict decodes that return on failure`);
    expect(!(/r\.Body|json\.(NewDecoder|Unmarshal)|io\.Read|FormValue|ParseForm/).test(s), `${f}: reads the body another way`);
    for (const h of names) {
        expect(order(goFn(f, h), 'if !decodeBody(w, r, &body, true) {', `.${handlers[h]}`), `${h}: the store is reached before the body is decoded`);
    }
}
for (const [f, h] of [['api_tracker_views.go', 'handlePatchIssueTemplate'], ['api_sprints.go', 'handlePatchSprints']]) {
    expect(goFn(f, h).includes('if body == nil {\n\t\twriteError(w, http.StatusBadRequest,'), `${h}: takes a JSON null`);
}
expect(order(goFn('api_issues.go', 'decodeBody'), 'return decodeBodyLimit(w, r, v, strict, maxBodyBytes)'), 'decodeBody: has no size cap');
expect(order(goFn('api_issues.go', 'decodeBodyLimit'), 'http.MaxBytesReader(w, r.Body, limit)', 'if strict {\n\t\tdec.DisallowUnknownFields()', 'dec.Decode(v)', 'if err = dec.Decode(&struct{}{}); err == io.EOF {\n\t\t\treturn true', 'return false'), 'decodeBodyLimit: no longer strict and capped');
expect(goFn('api_issues.go', 'handlePatchIssue').includes('decodeBody(w, r, &body, true)'), 'handlePatchIssue: due date and sprint are taken from a loose body');
expect(order(goFn('api_issue_files.go', 'handleUploadIssueFile'), 'CheckIssueFileRoom(', 'data, ok := p.readUpload(w, r)\n\tif !ok {\n\t\treturn\n', 'p.blobs.Put(data, name)'), 'upload: the file is not read through readUpload after the room check');
expect(order(goFn('api_drive_files.go', 'readUpload'), 'limit = *cfg.FileSettings.MaxFileSize', 'io.ReadAll(http.MaxBytesReader(w, r.Body, limit))', 'return nil, false'), 'readUpload: has no size limit');
done('H20 strict bodies');
