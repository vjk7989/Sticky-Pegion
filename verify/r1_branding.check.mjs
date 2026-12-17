// R1: no user-visible Mattermost name or logo in the shells, the report and the logo component.
import {read, expect, done} from './lib.mjs';

const root = read('webapp/channels/src/root.html');
expect((/<title>Sticky Pigeon<\/title>/).test(root), 'root.html <title> is not "Sticky Pigeon"');
expect((/application-name'?"? content='Sticky Pigeon'/).test(root), 'root.html application-name is not "Sticky Pigeon"');
expect(!(/<title>[^<]*mattermost/i).test(root), 'root.html title names Mattermost');
expect(!(/<meta[^>]*content=['"][^'"]*mattermost/i).test(root), 'root.html meta content names Mattermost');

const loader = read('webapp/channels/src/components/initial_loading_screen/initial_loading_screen_template.html');
expect(!(/mattermost/i).test(loader), 'first-load template names Mattermost');

const report = read('server/platform/shared/healthcheck/report/report.html.tmpl');
expect(!(/mattermost/i).test(report), 'health report template names Mattermost');
expect((/Sticky Pigeon/).test(report), 'health report template does not say Sticky Pigeon');

const logo = read('webapp/channels/src/components/widgets/icons/mattermost_logo.tsx');
expect((/defaultMessage: 'Sticky Pigeon Logo'/).test(logo), 'MattermostLogo label is not "Sticky Pigeon Logo"');

const names = read('webapp/channels/src/i18n/en.json');
// User-visible UI strings that start the product name must not be the upstream name in the two siteName fallbacks.
expect(!(/siteName\s*\|\|\s*['"]Mattermost['"]/).test(read('webapp/channels/src/root.html')), 'siteName fallback names Mattermost');
expect(names.length > 1000, 'en.json unreadable');
done('R1 branding');
