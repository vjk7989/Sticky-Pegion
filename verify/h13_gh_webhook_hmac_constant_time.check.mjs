// H13b: the GitHub webhook reads the raw body (capped at 1 MiB), takes X-Hub-Signature-256 as
// sha256=<64 hex>, computes HMAC-SHA256 over that raw body with the project's opened webhook secret,
// and compares with hmac.Equal once, answering 401 on a mismatch, before it decodes the payload or
// acts on the event. Nothing else compares the signature, and ghInbound is reached only past it.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const src = nl('workbench/server/github_webhook.go');
const m = (/\nfunc \(p \*Plugin\) handleGithubWebhook\([\s\S]*?\n\}/).exec(src);
expect(m, 'handleGithubWebhook not found');
const b = m ? m[0] : '';
const at = (s) => b.indexOf(s);
const read1 = at('body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))');
const hdr = at('hexSig, ok := strings.CutPrefix(r.Header.Get("X-Hub-Signature-256"), "sha256=")');
const dec = at('sig, decErr := hex.DecodeString(hexSig)');
const shape = b.search(/\tif !ok \|\| len\(hexSig\) != 64 \|\| decErr != nil \{\n\t\twriteError\(w, http\.StatusUnauthorized, "unauthorized"\)\n\t\treturn\n\t\}/);
const sec = at('secret, err := p.ghOpen(id, "secret", repo.SecretEnc)');
const mac = at('mac := hmac.New(sha256.New, secret)\n\tmac.Write(body)\n');
const cmp = b.search(/\tif !hmac\.Equal\(sig, mac\.Sum\(nil\)\) \{\n\t\twriteError\(w, http\.StatusUnauthorized, "unauthorized"\)\n\t\treturn\n\t\}/);
const inb = at('p.ghInbound(r.Context(), repo, body)');
expect(read1 >= 0, 'the webhook does not read the raw body through a 1 MiB MaxBytesReader');
expect(hdr >= 0, 'the webhook does not read X-Hub-Signature-256 with the sha256= prefix');
expect(dec >= 0 && shape >= 0, 'the webhook does not reject a signature that is not 64 hex characters with 401');
expect(sec >= 0, 'the webhook does not key the HMAC with the opened "secret" of this repo');
expect(mac >= 0, 'the webhook does not compute HMAC-SHA256 over the raw body');
expect(cmp >= 0, 'the webhook does not compare with hmac.Equal and return 401');
expect(inb >= 0, 'the webhook does not pass the verified body to ghInbound');
expect(read1 >= 0 && dec > hdr && shape > dec && mac > sec && mac > read1 && cmp > mac && inb > cmp,
    'the body read, signature parse, HMAC and compare are out of order, or ghInbound runs before the compare');
const before = b.slice(0, cmp < 0 ? b.length : cmp);
expect(!(/json\.|X-GitHub-Event|p\.ghInbound|p\.ghApplyIssue|p\.issues\.|DeleteGithubLink|CreateGithubLink/).test(before), 'the webhook decodes or acts on the payload before the compare');
expect(b.split('hmac.Equal(').length === 2, 'the webhook compares the signature more than once');
expect(!(/bytes\.Equal|subtle\.|EncodeToString|==\s*hexSig|hexSig\s*==|string\(sig\)|EqualFold\(hexSig/).test(b), 'the webhook compares the signature another way');
expect(b.split('mac.Write(').length === 2 && b.split('body =').length === 1 && b.split('body, err :=').length === 2, 'the MAC input is not exactly the raw body');
// ghInbound has exactly one caller, this handler, and it decodes the body itself.
let calls = 0;
for (const f of walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p))) {
    calls += (nl(f).match(/\bp\.ghInbound\(/g) || []).length;
}
expect(calls === 1, `ghInbound has ${calls} callers, want 1 (the verified webhook)`);
expect((/\nfunc \(p \*Plugin\) ghInbound\(ctx context\.Context, repo \*store\.GithubRepo, body \[\]byte\) \{[\s\S]*?json\.Unmarshal\(body, &ev\)/).test(src), 'ghInbound does not decode the body it was given');
done('H13b GitHub webhook HMAC constant-time');
