// H13: the Telegram bot token is a secret plugin setting. plugin.json declares TelegramBotToken
// as a text setting with secret: true, and the server reads that same key into its configuration.
import {expect, done, read} from './lib.mjs';

let manifest = null;
try {
    manifest = JSON.parse(read('workbench/plugin.json'));
} catch (e) {
    expect(false, `workbench/plugin.json does not parse: ${e.message}`);
}
const settings = manifest?.settings_schema?.settings ?? [];
const tok = settings.filter((s) => s.key === 'TelegramBotToken');
expect(tok.length === 1, `plugin.json declares TelegramBotToken ${tok.length} times, want 1`);
if (tok.length === 1) {
    expect(tok[0].secret === true, 'plugin.json: TelegramBotToken is not secret: true');
    expect(tok[0].type === 'text', `plugin.json: TelegramBotToken has type ${tok[0].type}, want text`);
    expect(tok[0].default === undefined, 'plugin.json: TelegramBotToken ships a default value');
}
const cfg = read('workbench/server/configuration.go').replace(/\r\n/g, '\n');
expect((/type configuration struct \{\n\tTelegramBotToken string\n\}/).test(cfg),
    'configuration.go: the configuration struct does not read the TelegramBotToken key');
expect((/\btoken := cfg\.TelegramBotToken\n/).test(cfg), 'configuration.go: the bot token is not taken from cfg.TelegramBotToken');
done('H13 Telegram token is a secret setting');
