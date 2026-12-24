// H19: The survey and recorder screens use no sp.errorText and no locale or ISO date call and show errors through ErrorBanner.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const W = 'webapp/workbench/src';

// The total of sp.errorText uses is pinned by h18_cards_no_new_errortext.
const files = walk(W, (p) => (/[\\/](surveys?_\w+|recorder\w*)\.tsx?$/).test(p) && !isTest(p));
expect(files.length === 7, `${files.length} survey and recorder files, not 7`);
for (const f of files) {
    const src = nl(f);
    expect(!(/sp\.errorText|danger-text/).test(src), `${f}: uses errorText`);
    expect(!(/toLocale\w*String|toISOString/).test(src), `${f}: uses a locale or ISO date call`);
}
for (const [f, banner] of [['survey_form', 'error'], ['survey_answer', 'error'], ['survey_share', 'error'], ['surveys_main', 'error'], ['surveys_main', 'resultsError'], ['recorder_panel', 'message']]) {
    expect(nl(`${W}/components/${f}.tsx`).includes(`<ErrorBanner message={${banner}}/>`), `${f}.tsx: ${banner} is not shown by ErrorBanner`);
}
done('H19 no new errortext');
