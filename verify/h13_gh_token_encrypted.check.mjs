// H13b: a GitHub token and webhook secret are stored only sealed. The migration has no plaintext
// token or secret column (only token_enc and secret_enc BYTEA), the store row carries only []byte
// TokenEnc/SecretEnc, and handleGithubConnect seals both with ghSeal (AES-GCM, random nonce, AAD
// bound to project and purpose) before CreateGithubRepo, and puts only the sealed bytes in the row.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const fn = (src, name) => {
    const m = new RegExp(`\\nfunc (?:\\([a-z] \\*?[A-Za-z]+\\) )?${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    return m ? m[0] : '';
};

// Migration: every column of every table; token/secret columns are exactly the two sealed ones.
const sql = nl('workbench/server/store/migrations/000012_github.up.sql');
const tables = [...sql.matchAll(/CREATE TABLE (\w+) \(([^;]*)\);/g)];
expect(tables.length === 2, `000012: ${tables.length} CREATE TABLE statements, want 2`);
const secretCols = [];
for (const [, table, cols] of tables) {
    for (const c of cols.split(/,\s*(?![^()]*\))/)) {
        const [name, type] = c.trim().split(/\s+/);
        if ((/token|secret|key|password|pat/i).test(name)) {
            secretCols.push(`${table}.${name} ${type}`);
        }
    }
}
expect(secretCols.join('|') === 'wb_github_repos.token_enc BYTEA|wb_github_repos.secret_enc BYTEA',
    `000012: token/secret columns are ${secretCols.join(', ')}, want only token_enc and secret_enc BYTEA`);
expect((/token_enc BYTEA NOT NULL, secret_enc BYTEA NOT NULL/).test(sql), '000012: token_enc/secret_enc are not BYTEA NOT NULL');
expect(!(/ALTER TABLE|ADD COLUMN/i).test(sql), '000012: the migration alters a table');

// Store: the row type carries only sealed bytes, and the column list matches.
const st = nl('workbench/server/store/github.go');
const row = (/\ntype GithubRepo struct \{([\s\S]*?)\n\}/).exec(st);
expect(row, 'store/github.go: GithubRepo not found');
const fields = row ? row[1].split('\n').map((l) => l.trim()).filter(Boolean) : [];
const secretFields = fields.filter((f) => (/token|secret/i).test(f));
expect(secretFields.join('|') === 'TokenEnc    []byte|SecretEnc   []byte',
    `store/github.go: GithubRepo token/secret fields are ${secretFields.join(', ')}, want TokenEnc and SecretEnc []byte`);
const cols = (/githubRepoCols = "([^"]*)"/).exec(st);
expect(cols && cols[1].split(', ').filter((c) => (/token|secret/).test(c)).join('|') === 'token_enc|secret_enc',
    'store/github.go: githubRepoCols does not read exactly token_enc and secret_enc');

// Connect: seal both, then build the row from the sealed values only, then store it.
const api = nl('workbench/server/api_github.go');
const conn = fn(api, 'handleGithubConnect');
expect(conn, 'api_github.go: handleGithubConnect not found');
const sealTok = conn.indexOf('tokenEnc, err := p.ghSeal(id, "token", []byte(in.Token))');
const sealSec = conn.indexOf('secretEnc, err = p.ghSeal(id, "secret", []byte(secret))');
const lit = conn.indexOf('row := &store.GithubRepo{ProjectID: id, Owner: owner, Repo: name, TokenEnc: tokenEnc, SecretEnc: secretEnc, HookID: hookID, ConnectedBy: requestUser(r)}');
const create = conn.indexOf('p.github.CreateGithubRepo(ctx, row)');
expect(sealTok >= 0, 'connect does not seal the token with ghSeal(id, "token", ...)');
expect(sealSec >= 0, 'connect does not seal the secret with ghSeal(id, "secret", ...)');
expect(lit >= 0, 'connect does not build the row from tokenEnc and secretEnc');
expect(sealTok >= 0 && sealSec > sealTok && lit > sealSec && create > lit, 'connect stores the row before sealing');
expect(conn.split('CreateGithubRepo(').length === 2, 'connect stores a repo row more than once');
expect(!(/tokenEnc\s*=[^=]|secretEnc\s*=[^=]/).test(conn.replace('secretEnc, err = p.ghSeal', '')), 'connect reassigns the sealed values');
const between = conn.slice(sealSec, create);
expect(!(/row\.(TokenEnc|SecretEnc)\s*=/).test(between), 'connect overwrites the sealed fields on the row');
// No other production code builds a GithubRepo token field.
for (const f of walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p))) {
    const s = nl(f);
    const n = (s.match(/TokenEnc:|SecretEnc:|\.TokenEnc\s*=[^=]|\.SecretEnc\s*=[^=]/g) || []).length;
    const want = f.replace(/\\/g, '/').endsWith('server/api_github.go') ? 2 : 0;
    expect(n === want, `${f}: sets TokenEnc/SecretEnc ${n} times, want ${want}`);
}

// ghSeal: AES-256-GCM with a fresh random nonce and AAD bound to project and purpose.
const cr = nl('workbench/server/github_crypto.go');
const seal = fn(cr, 'ghSeal');
expect(seal.includes('nonce := make([]byte, gcm.NonceSize())') && seal.includes('rand.Read(nonce)'), 'ghSeal does not draw a random nonce');
expect(seal.includes('return gcm.Seal(nonce, nonce, plain, ghAAD(projectID, purpose)), nil'), 'ghSeal does not return gcm.Seal with the project/purpose AAD');
expect(seal.split('\n').filter((l) => (/^\s*return\b.*plain/).test(l) && !l.trim().startsWith('return gcm.Seal(')).length === 0, 'ghSeal returns the plaintext');
expect(fn(cr, 'ghGCM').includes('aes.NewCipher(key)') && fn(cr, 'ghGCM').includes('cipher.NewGCM(block)'), 'ghGCM is not AES-GCM');
expect(fn(cr, 'ghAAD').includes('return []byte("wb-github:" + projectID + ":" + purpose)'), 'ghAAD does not bind project and purpose');
const key = fn(cr, 'ghKey');
expect(key.includes('if len(key) == 32 {') && key.includes('key = make([]byte, 32)') && key.includes('rand.Read(key)'), 'ghKey is not a random 32-byte key');
done('H13b GitHub token and secret stored sealed');
