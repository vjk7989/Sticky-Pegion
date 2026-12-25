// H20: An issue file is only ever downloaded: always an attachment of type octet-stream with nosniff, whatever type was stored.
import {expect, done, goFn, code, nl, order, count, SV, W} from './lib.mjs';

const F = 'api_issue_files.go';
const b = goFn(F, 'handleDownloadIssueFile');
expect(order(b, 'mime.FormatMediaType("attachment", map[string]string{"filename": f.Name})\n\tif disp == "" {\n\t\tdisp = "attachment"\n',
    'h.Set("Content-Type", "application/octet-stream")', 'h.Set("X-Content-Type-Options", "nosniff")', 'h.Set("Content-Disposition", disp)', 'w.WriteHeader(http.StatusOK)', 'w.Write(data)'), 'download: not a safe attachment');
expect(count(b, /\.(Set|Add)\(|\bw\.Write\(/g) === 5 && count(b, /disp = /g) === 1 && !(/inline|MimeType|ServeContent|h\[/).test(b), 'download: the headers can be something else');
expect(count(code(nl(`${SV}/${F}`)), /blobs\.Get\(/g) === 1, 'the bytes are sent somewhere else');
const web = code(nl(`${W}/components/issue_files.tsx`));
expect(count(web, /issueFileDownloadUrl\(/g) === 1 && (/href=\{issueFileDownloadUrl\(f\.id\)\}\s+download=\{true\}/).test(web), 'issue_files.tsx: the file is not a plain download link');
expect(!(/<(img|iframe|video|audio|embed|object)\b|window\.open|createObjectURL|dangerouslySetInnerHTML/).test(web), 'issue_files.tsx: a file is shown in the page');
done('H20 issue file attachment only');
