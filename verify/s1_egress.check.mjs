// S1: no Mattermost-hosted egress host in shipped runtime code (server, webapp src, desktop and mobile config). Docs links are not egress.
import {existsSync} from 'node:fs';
import {read, expect, walk, isTest, done} from './lib.mjs';

const HOSTS = (/releases\.mattermost\.com|community\.mattermost\.com\/api|api\.github\.com\/repos\/mattermost|raw\.githubusercontent\.com\/mattermost|push[a-z-]*\.mattermost\.com|hpns[a-z-]*\.mattermost|mattermost-cloud-preview-assets|latest\.mattermost\.com/i);
// ADR-086: MHPNS endpoint detection constants and the health rule that recognises the test push host. They detect hosts, the server never dials them by default.
const ALLOW = ['server/public/model/push_notification.go', 'server/platform/shared/healthcheck/rules/notifications/push.go'];
const norm = (p) => p.replace(/\\/g, '/');
const shipped = (p) => !isTest(p) && !(/[/\\](testdata|node_modules|i18n)[/\\]/).test(p) && !ALLOW.includes(norm(p));

const files = [
    ...walk('server', (p) => (/\.go$/).test(p) && shipped(p)),
    ...walk('webapp/channels/src', (p) => (/\.(tsx?|jsx?|html)$/).test(p) && shipped(p)),
    ...walk('webapp/platform', (p) => (/\.(tsx?|jsx?)$/).test(p) && shipped(p)),
];
// Desktop and mobile are sibling repos; cover them when present.
for (const p of ['../desktop/src/common/config/buildConfig.ts', '../mobile/assets/base/config.json']) {
    if (existsSync(p)) {
        files.push(p);
    }
}
expect(files.length > 1000, `only ${files.length} files scanned`);
for (const f of files) {
    read(f).split('\n').forEach((line, i) => {
        if (HOSTS.test(line)) {
            expect(false, `${norm(f)}:${i + 1} ${line.trim().slice(0, 120)}`);
        }
    });
}
for (const f of ALLOW) {
    expect(existsSync(f), `allowlisted file ${f} is gone; drop it from the allowlist`);
}
done('S1 egress');
