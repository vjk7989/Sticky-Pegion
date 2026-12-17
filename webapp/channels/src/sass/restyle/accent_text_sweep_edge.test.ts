// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';

import {Preferences} from 'mattermost-redux/constants';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.7.29 edge cases: primary colour used as TEXT moves to --sp-link (ADR-053/067/071); fills, borders and
// backgrounds stay on --button-bg. Two halves:
//  - the swept lines themselves, checked against DIFF, a fixture inlined from `git diff -U0` (CI clones are
//    shallow, so nothing here reads git);
//  - the APPLIED cascade on a realistic DOM for representative selectors, in sticky_pigeon_light and _dark,
//    like bare_routes_dark_edge.test.ts: Bootstrap 3 first, then sass/styles.scss and the component sheets,
//    matched with jsdom and ranked by !important, specificity and source order.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const compDir = path.join(srcDir, 'components');

const LINK = 'var(--sp-link)';

// Copy of the guard's (unexported) pattern; a test below proves the copy matches accent_text_guard.test.ts.
const FILL_AS_TEXT = /^\s*color\s*:\s*(?:var\(\s*--(?:button-bg|sp-primary)\s*[,)]|(?:functions\.)?v\(\s*(?:button-bg|sp-primary)\s*\)|rgba?\(\s*var\(\s*--button-bg-rgb\s*\)\s*(?:,\s*(?:1(?:\.0+)?|100%)\s*)?\))/i;

// An old text colour: anything the guard bans, or the two Sass variables swept with it.
const wasOldText = (line: string) => FILL_AS_TEXT.test(line) || (/^color:\s*variables\.\$(?:primary|link)-color;/).test(line);

// The one swept line that is not `color`: the app-bar letter badge painted its own `white` box, so with
// --sp-link text it read 2.66:1 in dark; fix round 1 moved that box to --sp-panel-bg (same hunk, -87,2 +87,2).
const BG_EXCEPTION = 'components/app_bar/app_bar.scss:87';

// ---- the diff, from `git diff HEAD -U0 -- 'webapp/channels/src/**/*.scss'` ---------------------------------
// file (under webapp/channels/src) | hunk ranges | indent | `-` line | `+` line (both with indentation stripped).
// A hunk of n lines is n consecutive rows with the same header, in order.
const DIFF = `
    components/admin_console/access_control/editors/shared.scss|-9 +9|4|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/access_control/editors/shared.scss|-36 +36|4|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/access_control/editors/table_editor/selector_menus.scss|-120 +120|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/access_control/modals/cel_help/cel_help_modal.scss|-26 +26|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/access_control/modals/job_details/job_details_modal.scss|-106 +106|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/access_control/modals/simulate_access/decision_details_modal.scss|-214 +214|4|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/access_control/modals/simulate_access/picker_row.scss|-119 +119|4|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/access_control/modals/simulate_access/picker_row.scss|-125 +125|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/access_control/modals/user_sync/user_sync_modal.scss|-26 +26|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/global_attributes/attribute_details/graph/parents_pane.scss|-213 +213|4|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/ip_filtering/add_edit_ip_filter_modal.scss|-52 +52|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/ip_filtering/delete_confirmation.scss|-51 +51|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/ip_filtering/edit_section/edit_sections.scss|-220 +220|16|color: var(--button-bg, rgba(28, 88, 217, 1));|color: var(--sp-link); // ADR-053
    components/admin_console/ip_filtering/save_confirmation_modal.scss|-51 +51|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/ldap_wizard/ldap_wizard.scss|-71 +71|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/ldap_wizard/ldap_wizard.scss|-110 +110|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/ldap_wizard/ldap_wizard.scss|-120 +120|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/ldap_wizard/ldap_wizard.scss|-148 +148|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/plugin_management/plugin_management.scss|-25 +25|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/session_attributes/session_attributes.scss|-174 +174|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/session_attributes/session_attributes.scss|-180 +180|4|color: var(--button-bg, #1c58d9);|color: var(--sp-link); // ADR-053
    components/admin_console/system_properties/ranked_schema_modal.scss|-105 +105|4|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/system_users/system_users_column_toggler_menu/system_users_column_toggler.scss|-7 +7|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/system_users/system_users_date_range_menu/system_users_date_range_menu.scss|-21 +21|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/admin_console/team_channel_settings/team/details/team_level_access_rules.scss|-27 +27|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/advanced_text_editor/help_button/help_button.scss|-19 +19|12|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    components/advanced_text_editor/wysiwyg_editor/wysiwyg_editor.scss|-153 +153|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/advanced_text_editor/wysiwyg_editor/wysiwyg_editor.scss|-211 +211|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/alert_banner/alert_banner.scss|-111 +111|12|color: var(--sp-primary); // ADR-053|color: var(--sp-link); // ADR-053
    components/app_bar/app_bar.scss|-87,2 +87,2|16|background-color: white;|background-color: var(--sp-panel-bg); // ADR-053
    components/app_bar/app_bar.scss|-87,2 +87,2|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/app_bar/app_bar.scss|-127 +127|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/boards_empty_state/boards_empty_state.scss|-25 +25|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/browse_channels/browse_channels.scss|-230 +230|28|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/channel_notifications_modal/channel_notifications_modal.scss|-73 +73|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/channel_settings_modal/channel_access_rules_confirm_modal.scss|-93 +93|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/channel_settings_modal/channel_settings_access_rules_tab.scss|-84 +84|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/channel_settings_modal/channel_settings_permissions_policy_tab.scss|-28 +28|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/channel_settings_modal/channel_settings_permissions_policy_tab.scss|-80 +80|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/channel_settings_modal/channel_settings_permissions_policy_tab.scss|-347 +347|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/common/agents/agent_dropdown.scss|-105 +105|16|color: var(--button-bg) !important;|color: var(--sp-link) !important; // ADR-053
    components/common/multi_select_cards/multi_select_card.scss|-68 +68|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/create_recap_modal/create_recap_modal.scss|-69 +69|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/create_recap_modal/create_recap_modal.scss|-223 +223|28|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/create_recap_modal/create_recap_modal.scss|-275 +275|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/custom_status/custom_status.scss|-81 +81|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/custom_status/custom_status.scss|-177 +177|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/date_picker/date_picker.scss|-79 +79|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/date_picker/date_picker.scss|-112 +112|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/drafts/drafts_and_schedule_posts.scss|-58 +58|24|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/global_header/left_controls/left_controls.scss|-93 +93|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/global_header/left_controls/left_controls.scss|-101 +101|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/global_header/left_controls/left_controls.scss|-106 +106|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/global_header/left_controls/left_controls.scss|-117 +117|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/global_header/left_controls/left_controls.scss|-155 +155|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/help/help.scss|-82 +82|12|color: var(--button-bg, #166de0);|color: var(--sp-link); // ADR-053
    components/help/help.scss|-118 +118|16|color: var(--button-bg, #166de0);|color: var(--sp-link); // ADR-053
    components/help/help.scss|-280 +280|20|color: var(--button-bg, #166de0);|color: var(--sp-link); // ADR-053
    components/help/help.scss|-325 +325|16|color: var(--button-bg, #166de0);|color: var(--sp-link); // ADR-053
    components/invitation_modal/invite_as.scss|-40 +40|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/new_search/select_team.scss|-27 +27|8|color: var(--button-bg, #1c58d9);|color: var(--sp-link); // ADR-053
    components/no_results_indicator/no_results_indicator.scss|-69 +69|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/plugin_marketplace/marketplace_modal.scss|-80 +80|20|color: var(--sp-primary); // ADR-053|color: var(--sp-link); // ADR-053
    components/post_view/reaction/reaction.scss|-48 +48|12|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    components/post_view/reaction/reaction.scss|-64 +64|12|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    components/post_view/reaction/reaction.scss|-99 +99|8|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    components/post_view/reaction/reaction.scss|-108 +108|12|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    components/preparing_workspace/invite_members_link.scss|-46 +46|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/preparing_workspace/preparing_workspace.scss|-20 +20|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/product_rail/product_rail.scss|-76 +76|8|color: var(--sp-primary); // ADR-053|color: var(--sp-link); // ADR-053
    components/property_fields/hierarchical_value_menu/hierarchical_value_menu.scss|-364 +364|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/purchase_modal/icon_message.scss|-86 +86|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/recaps/recaps.scss|-70 +70|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/recaps/recaps.scss|-185 +185|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/recaps/recaps.scss|-301 +301|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/recaps/recaps.scss|-366 +366|32|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/recaps/recaps.scss|-377 +377|28|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/remove_flagged_message_confirmation_modal/report_notice.scss|-54 +54|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/search_results/files_filter_menu.scss|-15 +15|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/tabs/tabs/style.scss|-40 +40|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/team_settings/team_access_policies_tab/sync_status_footer.scss|-19 +19|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/team_settings/team_membership_tab/team_membership_tab.scss|-76 +76|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/trial_benefits_modal/trial_benefits_modal.scss|-65 +65|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/user_account_menu/user_account_menu.scss|-70 +70|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/user_groups_modal/user_groups_modal.scss|-148 +148|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/user_groups_modal/user_groups_modal.scss|-156 +156|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/user_groups_modal/user_groups_modal.scss|-240 +240|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/user_groups_modal/user_groups_modal.scss|-254 +254|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/user_settings/modal/user_settings_modal.scss|-77 +77|12|color: var(--sp-primary); // ADR-053|color: var(--sp-link); // ADR-053
    components/user_settings/modal/user_settings_modal.scss|-80 +80|16|color: var(--sp-primary); // ADR-053|color: var(--sp-link); // ADR-053
    components/widgets/advanced_textbox/advanced_textbox.scss|-38 +38|12|color: var(--button-bg); // Change color to match the border when focused|color: var(--sp-link); // ADR-053 Change color to match the border when focused
    components/widgets/menu/menu.scss|-148 +148|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/widgets/menu/menu_items/menu_item.scss|-224 +224|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/widgets/menu/menu_items/menu_item.scss|-231 +231|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/widgets/menu/menu_items/menu_item.scss|-236 +236|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/widgets/menu/menu_items/menu_item.scss|-248 +248|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/widgets/menu/menu_items/menu_item.scss|-254 +254|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/widgets/menu/menu_items/restricted_indicator.scss|-17 +17|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/widgets/modals/components/modal_sidebar.scss|-33 +33|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    components/widgets/tag/alert_tag.scss|-40 +40|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/base/_typography.scss|-31 +31|4|color: variables.$link-color;|color: var(--sp-link); // ADR-053
    sass/components/_buttons.scss|-306 +306|8|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/components/_buttons.scss|-346 +346|8|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/components/_channel-header__icon.scss|-54 +54|8|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/components/_channel-header__icon.scss|-58 +58|12|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/components/_channel-header__icon.scss|-62 +62|12|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/components/_channel-header__icon.scss|-69 +69|8|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/components/_channel-header__icon.scss|-166 +166|8|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/components/_channel-invite-modal.scss|-111 +111|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_channel-invite-modal.scss|-150 +150|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_channel-switcher.scss|-164 +164|24|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_day-picker.scss|-72 +72|12|color: var(--button-bg) !important;|color: var(--sp-link) !important; // ADR-053
    sass/components/_emoji-picker-tabs.scss|-35 +35|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_emoji-picker-tabs.scss|-42 +42|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_emoticons.scss|-354 +354|12|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_emoticons.scss|-565 +565|8|color: var(--button-bg) !important; // it gets overriden by link color|color: var(--sp-link) !important; // ADR-053 it gets overriden by link color
    sass/components/_files.scss|-85 +85|12|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_modal.scss|-369 +369|16|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_modal.scss|-1142 +1142|8|color: variables.$primary-color;|color: var(--sp-link); // ADR-053
    sass/components/_modal.scss|-1150 +1150|12|color: variables.$primary-color;|color: var(--sp-link); // ADR-053
    sass/components/_post.scss|-351 +351|12|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_post.scss|-411 +411|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_post.scss|-1554 +1554|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_post.scss|-1681 +1681|8|color: variables.$primary-color;|color: var(--sp-link); // ADR-053
    sass/components/_post.scss|-2295 +2295|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_search.scss|-213 +213|12|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/components/_search.scss|-478 +478|8|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    sass/layout/_headers.scss|-39 +39|16|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/layout/_headers.scss|-84 +84|12|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/layout/_headers.scss|-87 +87|16|color: var(--sp-primary);|color: var(--sp-link); // ADR-053
    sass/layout/_sidebar-left.scss|-417 +417|20|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/layout/_sidebar-right.scss|-179 +179|12|color: functions.v(button-bg);|color: var(--sp-link); // ADR-053
    sass/routes/_admin-console.scss|-1139 +1139|8|color: variables.$primary-color;|color: var(--sp-link); // ADR-053
    sass/routes/_settings.scss|-876 +876|16|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/routes/_signup.scss|-470 +470|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/utils/_mixins.scss|-123 +123|4|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/utils/_mixins.scss|-200 +200|4|color: var(--button-bg);|color: var(--sp-link); // ADR-053
    sass/utils/_mixins.scss|-322 +322|8|color: var(--button-bg);|color: var(--sp-link); // ADR-053
`;

type Change = {file: string; hunk: string; oldStart: number; oldCount: number; newStart: number; newCount: number; line: number; indent: number; before: string; after: string};

const CHANGES: Change[] = DIFF.trim().split('\n').map((row, i, rows) => {
    const [file, hunk, indent, before, after] = row.trim().split('|');
    const m = (/^-(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))?$/).exec(hunk);
    if (!m) {
        throw new Error(`bad hunk header ${hunk} in ${file}`);
    }

    // Position inside its hunk: rows before it with the same file and header.
    let offset = 0;
    while (offset < i && rows[i - offset - 1].trim().startsWith(`${file}|${hunk}|`)) {
        offset++;
    }
    return {
        file,
        hunk,
        oldStart: Number(m[1]),
        oldCount: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newCount: m[4] === undefined ? 1 : Number(m[4]),
        line: Number(m[3]) + offset,
        indent: Number(indent),
        before,
        after,
    };
});

const FILES = [...new Set(CHANGES.map((c) => c.file))];
const HUNKS = [...new Map(CHANGES.map((c) => [`${c.file}|${c.hunk}`, c])).values()];
const fileLines = (rel: string) => fs.readFileSync(path.join(srcDir, rel), 'utf8').split(/\r?\n/);
const at = (c: Change) => `${c.file}:${c.line}`;

// `prop: value` of one scss line, comment and !important split off.
function parseDecl(line: string): {prop: string; value: string; important: boolean; comment: string} {
    const m = (/^([-\w]+)\s*:\s*(.*?)\s*(!important)?\s*;\s*(?:\/\/\s?(.*))?$/).exec(line.trim());
    if (!m) {
        throw new Error(`not a declaration: ${line}`);
    }
    return {prop: m[1], value: m[2], important: Boolean(m[3]), comment: (m[4] ?? '').trim()};
}

// =========================================================================================================
// The swept lines

describe('3b.7.29 edge: the swept lines (inlined -U0 fixture)', () => {
    // From `git diff HEAD -U0` after fix round 1: 137 hunks, 138 changed lines, 82 files. The sum of the hunk
    // line counts must equal the fixture rows exactly, so a row dropped from or added to the fixture fails here.
    test('the fixture is the whole sweep: 138 changed lines, 137 hunks, 82 files', () => {
        expect(CHANGES).toHaveLength(138);
        expect(HUNKS).toHaveLength(137);
        expect(FILES).toHaveLength(82);
        expect(HUNKS.reduce((sum, h) => sum + h.newCount, 0)).toBe(CHANGES.length);
        expect(HUNKS.reduce((sum, h) => sum + h.oldCount, 0)).toBe(CHANGES.length);
    });

    test('each hunk has exactly as many fixture rows as its header says', () => {
        const bad = HUNKS.filter((h) => CHANGES.filter((c) => c.file === h.file && c.hunk === h.hunk).length !== h.newCount);
        expect(bad).toEqual([]);
    });

    test('every hunk is -N,n +N,n: lines swapped in place, same start, same count (same-line rule)', () => {
        const bad = HUNKS.filter((h) => h.oldStart !== h.newStart || h.oldCount !== h.newCount);
        expect(bad).toEqual([]);
    });

    test('the one multi-line hunk is the app-bar badge, background + text, -87,2 +87,2', () => {
        expect(HUNKS.filter((h) => h.newCount !== 1).map((h) => `${h.file}|${h.hunk}`)).toEqual(['components/app_bar/app_bar.scss|-87,2 +87,2']);
    });

    test.each(FILES)('%s keeps its newline count (hunk deltas sum to 0)', (file) => {
        const delta = HUNKS.filter((h) => h.file === file).reduce((sum, h) => sum + (h.newCount - h.oldCount), 0);
        expect(delta).toBe(0);
    });

    test('every swept line still sits at its number with its indentation, as the + line', () => {
        const drift: string[] = [];
        for (const c of CHANGES) {
            const line = fileLines(c.file)[c.line - 1] ?? '';
            const indent = line.length - line.trimStart().length;
            if (line.trim() !== c.after || indent !== c.indent) {
                drift.push(`${at(c)}: ${JSON.stringify(line)}`);
            }
        }
        expect(drift).toEqual([]);
    });

    test('every - line was an old text colour and every + line is color: var(--sp-link) with // ADR-053', () => {
        for (const c of CHANGES.filter((x) => at(x) !== BG_EXCEPTION)) {
            const now = parseDecl(c.after);
            expect([at(c), wasOldText(c.before)]).toEqual([at(c), true]);
            expect(parseDecl(c.before).value).not.toBe(LINK);
            expect(now.prop).toBe('color');
            expect(now.value).toBe(LINK);
            expect(now.comment.startsWith('ADR-053')).toBe(true);
        }
    });

    test('fix round 1: the 7 fallback-form lines var(--button-bg, <literal>) were swept', () => {
        const fallback = CHANGES.filter((c) => (/^color:\s*var\(--button-bg,/).test(c.before)).map(at);
        expect(fallback).toEqual([
            'components/admin_console/ip_filtering/edit_section/edit_sections.scss:220',
            'components/admin_console/session_attributes/session_attributes.scss:180',
            'components/help/help.scss:82',
            'components/help/help.scss:118',
            'components/help/help.scss:280',
            'components/help/help.scss:325',
            'components/new_search/select_team.scss:27',
        ]);
    });

    test('AC: .color--link ($link-color) and exactly 4 $primary-color lines (_modal x2, _post, _admin-console) were swept', () => {
        const by = (v: string) => CHANGES.filter((c) => parseDecl(c.before).value === v).map(at);
        expect(by('variables.$link-color')).toEqual(['sass/base/_typography.scss:31']);
        expect(fileLines('sass/base/_typography.scss').slice(29, 31).join('\n')).toMatch(/\.color--link \{\n\s+color: var\(--sp-link\)/);
        expect(by('variables.$primary-color')).toEqual([
            'sass/components/_modal.scss:1142',
            'sass/components/_modal.scss:1150',
            'sass/components/_post.scss:1681',
            'sass/routes/_admin-console.scss:1139',
        ]);
    });

    test('the swept files no longer use $primary-color or $link-color as text', () => {
        const left: string[] = [];
        for (const file of FILES) {
            fileLines(file).forEach((line, i) => {
                if ((/^\s*color\s*:\s*(?:variables\.)?\$(?:primary|link)-color\b/).test(line)) {
                    left.push(`${file}:${i + 1}`);
                }
            });
        }
        expect(left).toEqual([]);
    });
});

describe('3b.7.29 edge: property precision', () => {
    const NOT_TEXT = ['border-color', 'background-color', 'outline-color', 'fill', 'stroke', 'caret-color', 'text-decoration-color'];

    test.each(NOT_TEXT)('no swept line is %s (on either side of the diff), the app-bar badge box excepted', (prop) => {
        const hits = CHANGES.filter((c) => at(c) !== BG_EXCEPTION && (parseDecl(c.before).prop === prop || parseDecl(c.after).prop === prop));
        expect(hits).toEqual([]);
    });

    test('every swept line is `color` on both sides, except the one background-color line', () => {
        const props = CHANGES.map((c) => [at(c), parseDecl(c.before).prop, parseDecl(c.after).prop].join(' '));
        expect(props.filter((p) => !p.endsWith(' color color'))).toEqual([`${BG_EXCEPTION} background-color background-color`]);
    });

    test('the background-color exception: white -> var(--sp-panel-bg), still not --button-bg, still not --sp-link', () => {
        const c = CHANGES.find((x) => at(x) === BG_EXCEPTION)!;
        expect(parseDecl(c.before).value).toBe('white');
        expect(parseDecl(c.after)).toEqual({prop: 'background-color', value: 'var(--sp-panel-bg)', important: false, comment: 'ADR-053'});
    });

    test('opposite direction: the diff introduced no *-color: var(--sp-link) (borders, fills stay on --button-bg)', () => {
        const hits = CHANGES.filter((c) => (/^[-\w]+-color\s*:\s*var\(--sp-link\)/).test(c.after));
        expect(hits).toEqual([]);
    });

    test('no swept line moved a fill, border, background, shadow or outline off --button-bg / --sp-primary', () => {
        const hits = CHANGES.filter((c) => (/^(?:fill|stroke|border|background|box-shadow|outline)/).test(c.before) && (/button-bg|sp-primary/).test(c.before));
        expect(hits).toEqual([]);
        expect(CHANGES.filter((c) => (/^(?:fill|stroke|border|background|box-shadow|outline)/).test(c.before)).map(at)).toEqual([BG_EXCEPTION]);
    });
});

describe('3b.7.29 edge: !important and trailing comments survive the swap', () => {
    const important = CHANGES.filter((c) => parseDecl(c.before).important);

    // The brief says 2 !important lines; the diff has 3 (agent_dropdown, _day-picker, _emoticons).
    test('the !important lines are agent_dropdown:105, _day-picker:72 and _emoticons:565', () => {
        expect(important.map(at)).toEqual([
            'components/common/agents/agent_dropdown.scss:105',
            'sass/components/_day-picker.scss:72',
            'sass/components/_emoticons.scss:565',
        ]);
    });

    test.each(important.map((c) => [at(c), c]))('%s keeps !important after the swap', (_, c) => {
        const now = parseDecl((c as Change).after);
        expect(now.important).toBe(true);
        expect((c as Change).after).toMatch(/var\(--sp-link\) !important; \/\/ ADR-053/);
    });

    test('no line gained !important it did not have', () => {
        expect(CHANGES.filter((c) => !parseDecl(c.before).important && parseDecl(c.after).important)).toEqual([]);
    });

    const commented = CHANGES.filter((c) => parseDecl(c.before).comment && parseDecl(c.before).comment !== 'ADR-053');

    test('the 2 lines with a prior free-text comment are advanced_textbox:38 and _emoticons:565', () => {
        expect(commented.map(at)).toEqual([
            'components/widgets/advanced_textbox/advanced_textbox.scss:38',
            'sass/components/_emoticons.scss:565',
        ]);
    });

    test.each(commented.map((c) => [at(c), c]))('%s keeps its comment text after // ADR-053', (_, c) => {
        const was = parseDecl((c as Change).before).comment;
        expect(parseDecl((c as Change).after).comment).toBe(`ADR-053 ${was}`);
    });

    test('lines that already carried // ADR-053 keep exactly one tag', () => {
        const tagged = CHANGES.filter((c) => parseDecl(c.before).comment === 'ADR-053');
        expect(tagged).toHaveLength(5);
        for (const c of tagged) {
            expect(c.after.match(/ADR-053/g)).toHaveLength(1);
        }
    });
});

// =========================================================================================================
// Hover / active parity: a sibling state rule that still paints the text an old blue literal

describe('3b.7.29 edge: hover/active parity', () => {
    const OLD_BLUE = /#166de0|#1c58d9|#2389d7|rgba?\(\s*35\s*,\s*137\s*,\s*215/i;
    const STATE = /:hover|:active|:focus|--active|\.active/;

    // Selector stack per line: the open block headers that enclose it.
    function stacks(lines: string[]): string[][] {
        const out: string[][] = [];
        const stack: string[] = [];
        let header = '';
        for (const raw of lines) {
            out.push([...stack]);
            const line = raw.replace(/\/\/.*$/, '');
            for (const ch of line) {
                if (ch === '{') {
                    stack.push(header.trim());
                    header = '';
                } else if (ch === '}') {
                    stack.pop();
                    header = '';
                } else if (ch === ';') {
                    header = '';
                } else {
                    header += ch;
                }
            }
            header += ' ';
        }
        return out;
    }

    test('no swept rule has a :hover / :active / --active sibling or child still setting color to an old blue literal', () => {
        const findings: string[] = [];
        for (const file of FILES) {
            const lines = fileLines(file);
            const st = stacks(lines);
            const parents = CHANGES.filter((c) => c.file === file).map((c) => st[c.line - 1].slice(0, -1).join(' > '));
            lines.forEach((line, i) => {
                if (!(/^\s*color\s*:/).test(line) || !OLD_BLUE.test(line)) {
                    return;
                }
                const own = st[i];
                const ownPath = own.join(' > ');
                if (STATE.test(own[own.length - 1] ?? '') && parents.some((p) => ownPath.startsWith(p))) {
                    findings.push(`${file}:${i + 1}: ${line.trim()}`);
                }
            });
        }
        expect(findings).toEqual([]);
    });
});

// =========================================================================================================
// Guard robustness

describe('3b.7.29 edge: accent_text_guard robustness', () => {
    const guardPath = path.join(sassDir, 'accent_text_guard.test.ts');
    const guardSrc = fs.readFileSync(guardPath, 'utf8');

    test('the copied pattern matches the guard source byte for byte', () => {
        const m = (/const FILL_AS_TEXT = (\/.*\/[a-z]*);/).exec(guardSrc);
        expect(m?.[1]).toBe(String(FILL_AS_TEXT));
    });

    // CSS property names are ASCII case-insensitive (CSS Syntax 3), and CSS allows whitespace around the custom
    // property name inside var() (CSS Variables 1); Sass passes both through and no stylelint rule forbids them.
    test.each([
        ['no space after the colon', 'color:var(--button-bg);'],
        ['a space before the colon', 'color : var(--button-bg);'],
        ['a multi-selector rule body', '.a,\n.b {\n    color: var(--button-bg);\n}'],
        ['color nested in &:hover', '    &:hover {\n        color: var(--sp-primary);\n    }'],
        ['functions.v(sp-primary) with !important', '            color: functions.v(sp-primary) !important;'],
        ['uppercase COLOR:', '    COLOR: var(--button-bg);'],
        ['mixed-case Color: on --sp-primary', '    Color: var(--sp-primary);'],
        ['inner spaces var( --button-bg )', '    color: var( --button-bg );'],
        ['inner spaces in functions.v( button-bg )', '    color: functions.v( button-bg );'],
        ['the fallback form var(--button-bg, #1c58d9)', '    color: var(--button-bg, #1c58d9);'],
        ['the fallback form with an rgba() fallback', '    color: var(--button-bg, rgba(28, 88, 217, 1));'],
        ['the fallback form with spaces var( --sp-primary , #166de0 )', '    color: var( --sp-primary , #166de0 );'],
        ['rgb(var(--button-bg-rgb)) (no alpha)', '    color: rgb(var(--button-bg-rgb));'],
    ])('catches %s', (_, scss) => {
        expect(scss.split('\n').some((l) => FILL_AS_TEXT.test(l))).toBe(true);
    });

    test.each([
        ['background-color', '    background-color: var(--button-bg);'],
        ['background-color in the fallback form', '    background-color: var(--button-bg, #1c58d9);'],
        ['a custom property ending in -color', '    --custom-color: var(--button-bg);'],
        ['border-color', '    border-color: var(--sp-primary);'],
        ['a // comment line holding the pattern', '    // color: var(--button-bg);'],
        ['a /* */ comment holding the pattern', '    /* color: var(--button-bg); */'],
        ['outline-color', '    outline-color: functions.v(button-bg);'],
        ['the new text colour', '    color: var(--sp-link); // ADR-053'],
        ['the -rgb channel variable', '    color: var(--button-bg-rgb);'],
        ['a longer variable name sharing the prefix', '    color: var(--button-bg-8, rgba(28, 88, 217, 0.08));'],
        ['rgba() over the channels (a tint, not the fill)', '    color: rgba(var(--button-bg-rgb), 0.8);'],
        ['rgba() with alpha 0.88', '    color: rgba(var(--button-bg-rgb), 0.88);'],
    ])('does not flag %s', (_, line) => {
        expect(FILL_AS_TEXT.test(line)).toBe(false);
    });

    test('it skips test files: it only reads .scss, while test files (itself included) hold the pattern', () => {
        expect(guardSrc).toMatch(/e\.name\.endsWith\('\.scss'\)/);
        expect(guardSrc.split('\n').some((l) => FILL_AS_TEXT.test(l.replace(/^\s*'|',?$/g, '')))).toBe(true);
    });

    test.todo('guard gap: $primary-color / $link-color as text are swept but not banned by the guard');
});

describe('3b.7.29 edge: leftovers out of scope', () => {
    test.todo('alert_banner.scss:76 .AlertBanner__buttonRight still paints text the hard-coded old blue #1c58d9 ' +
        '(not a hover/active sibling of a swept rule, so outside the parity check)');

    test.todo('_modal.scss:1132 `color: (--center-channel-color, 0.72);` is not a valid colour (looks like a missing ' +
        'rgba(var(--center-channel-color-rgb), 0.72)); not part of this diff');
});

// =========================================================================================================
// Compiled cascade, both built-in themes

function nodeModule(...parts: string[]): string {
    const found = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', ...parts)).find((p) => fs.existsSync(p));
    if (!found) {
        throw new Error(`${parts.join('/')} not found in node_modules`);
    }
    return found;
}

function compileBundle(): string {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const sass = require(nodeModule('sass', 'sass.node.js'));
    const stylesPath = path.join(sassDir, 'styles.scss');
    const app = sass.compileString(fs.readFileSync(stylesPath, 'utf8').replace(/@import '~[^']+';/g, ''), {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${stylesPath.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
    return [
        fs.readFileSync(nodeModule('bootstrap', 'dist', 'css', 'bootstrap.css'), 'utf8'),
        app,
        compileScss(path.join(compDir, 'app_bar', 'app_bar.scss')),
        compileScss(path.join(compDir, 'post_view', 'reaction', 'reaction.scss')),
        compileScss(path.join(compDir, 'drafts', 'drafts_and_schedule_posts.scss')),
        compileScss(path.join(compDir, 'advanced_text_editor', 'wysiwyg_editor', 'wysiwyg_editor.scss')),
        compileScss(path.join(compDir, 'help', 'help.scss')),
        compileScss(path.join(compDir, 'new_search', 'select_team.scss')),
    ].join('\n');
}

type Spec = [number, number, number];
const cmpSpec = (a: Spec, b: Spec) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);

function splitTop(s: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === sep && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim()).filter(Boolean);
}

function closeParen(s: string, open: number): number {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')' && --depth === 0) {
            return i;
        }
    }
    return s.length - 1;
}

function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    const ident = /^-?[_a-zA-Z\\][-_a-zA-Z0-9\\]*/;
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        const rest = (from: number) => (ident.exec(sel.slice(from))?.[0].length ?? 0);
        if (ch === '#') {
            sp[0]++;
            i += 1 + rest(i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i += 1 + rest(i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':' && sel[i + 1] === ':') {
            sp[2]++;
            i += 2 + rest(i + 2);
        } else if (ch === ':') {
            const name = ident.exec(sel.slice(i + 1))?.[0] ?? '';
            const end = i + 1 + name.length;
            if (sel[end] === '(') {
                const close = closeParen(sel, end);
                if (['is', 'not', 'has'].includes(name)) {
                    const best = splitTop(sel.slice(end + 1, close), ',').map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
                    sp[0] += best[0];
                    sp[1] += best[1];
                    sp[2] += best[2];
                } else if (name !== 'where') {
                    sp[1]++;
                }
                i = close + 1;
            } else {
                sp[1]++;
                i = end;
            }
        } else if ((/[a-zA-Z*]/).test(ch)) {
            if (ch !== '*') {
                sp[2]++;
            }
            i += Math.max(1, rest(i));
        } else {
            i++;
        }
    }
    return sp;
}

// jsdom cannot put an element in :hover/:active/:focus. Each state pseudo-class becomes a marker class of the
// same specificity (0,1,0), so a test can force a state by adding the class.
function forceable(sel: string): string {
    return sel.
        replace(/:focus-within(?![-\w])/g, '.pseudo-focus-within').
        replace(/:focus-visible(?![-\w])/g, '.pseudo-focus-visible').
        replace(/:focus(?![-\w])/g, '.pseudo-focus').
        replace(/:hover(?![-\w])/g, '.pseudo-hover').
        replace(/:active(?![-\w])/g, '.pseudo-active');
}

function mediaMatches(params: string, width: number): boolean {
    return params.split(',').some((query) => {
        const q = query.trim().toLowerCase();
        if ((/\bprint\b|\bnot\b/).test(q)) {
            return false;
        }
        return (q.match(/\([^)]*\)/g) || []).every((f) => {
            const m = (/^\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)$/).exec(f);
            if (!m) {
                return false;
            }
            return m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]);
        });
    });
}

type Entry = {selectors: Array<{text: string; match: string; spec: Spec}>; media: string[]; decls: Array<{prop: string; value: string; important: boolean; order: number}>};

function parseSheet(css: string): Entry[] {
    const out: Entry[] = [];
    let order = 0;
    postcss.parse(css).walkRules((rule: Rule) => {
        const media: string[] = [];
        for (let n = rule.parent as Container | undefined; n && n.type !== 'root'; n = n.parent as Container | undefined) {
            if (n.type === 'atrule') {
                const at = n as AtRule;
                if (at.name.endsWith('keyframes') || at.name === 'supports') {
                    return;
                }
                if (at.name === 'media') {
                    media.push(at.params);
                }
            }
        }
        const decls: Entry['decls'] = [];
        rule.each((d) => {
            if (d.type === 'decl') {
                decls.push({prop: d.prop.toLowerCase(), value: d.value.replace(/\s+/g, ' ').trim(), important: Boolean(d.important), order: ++order});
            }
        });
        if (decls.length) {
            out.push({
                selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()).map((text) => ({text, match: forceable(text), spec: specificity(text)})),
                media,
                decls,
            });
        }
    });
    return out;
}

function longhands(prop: string, value: string): Array<[string, string]> {
    if (prop === 'background') {
        const color = splitTop(value, ' ').find((t) => (/^(var\(|rgba?\(|hsla?\(|#)/).test(t) || ['transparent', 'inherit', 'white', 'black', 'currentcolor', 'none'].includes(t.toLowerCase()));
        return [['background-color', color === 'none' || !color ? 'transparent' : color]];
    }
    return [[prop, value]];
}

type Winner = {value: string; selector: string};

const bundle = parseSheet(compileBundle());

function applied(el: Element, width = 1440): Record<string, Winner> {
    const won: Record<string, Winner & {spec: Spec; order: number; important: boolean}> = {};
    for (const entry of bundle) {
        if (!entry.media.every((m) => mediaMatches(m, width))) {
            continue;
        }
        let best: Entry['selectors'][number] | undefined;
        for (const sel of entry.selectors) {
            let ok = false;
            try {
                ok = el.matches(sel.match);
            } catch {
                ok = false;
            }
            if (ok && (!best || cmpSpec(sel.spec, best.spec) > 0)) {
                best = sel;
            }
        }
        if (!best) {
            continue;
        }
        for (const d of entry.decls) {
            for (const [prop, value] of longhands(d.prop, d.value)) {
                const cur = won[prop];
                const beats = !cur || (d.important && !cur.important) ||
                    (d.important === cur.important && (cmpSpec(best.spec, cur.spec) > 0 || (cmpSpec(best.spec, cur.spec) === 0 && d.order >= cur.order)));
                if (beats) {
                    won[prop] = {value, selector: best.text, spec: best.spec, order: d.order, important: d.important};
                }
            }
        }
    }
    return won;
}

// The inherited `color`: the nearest ancestor-or-self with a winning, non-inherit value.
function textColor(el: Element): Winner {
    for (let n: Element | null = el; n; n = n.parentElement) {
        const c = applied(n).color;
        if (c && !['inherit', 'unset'].includes(c.value.toLowerCase())) {
            return c;
        }
    }
    throw new Error('no color rule up to <html>');
}

// ---- colour maths ----------------------------------------------------------------------------------------

type RGB = [number, number, number];
type Mode = 'light' | 'dark';
type Theme = Record<string, string>;
type Paint = {rgb: RGB; alpha: number};

const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));

function hexRgb(hex: string): Paint {
    let h = hex.replace('#', '');
    if (h.length === 3 || h.length === 4) {
        h = h.split('').map((c) => c + c).join('');
    }
    const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
    return {rgb, alpha: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1};
}

function luminance(rgb: RGB): number {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGB, b: RGB): number {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

const over = (fg: Paint, back: RGB) => fg.rgb.map((c, i) => (fg.alpha * c) + ((1 - fg.alpha) * back[i])) as RGB;

// A token's value in one mode: the html[data-sp-theme] block first, then :root.
function token(name: string, mode: Mode): string | undefined {
    for (const s of [`html[data-sp-theme="${mode}"]`, `html[data-sp-theme=${mode}]`, ':root']) {
        const d = declsFor(tokensCss, s).find((x) => x.prop === name);
        if (d) {
            return d.value;
        }
    }
    return undefined;
}

// --center-channel-color -> centerChannelColor, the theme key the app writes the variable from.
const themeKey = (name: string) => name.replace(/^--/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function varRgb(name: string, t: Theme, mode: Mode): RGB {
    const v = token(name, mode);
    if (v) {
        const ref = (/^var\((--[\w-]+)\)$/).exec(v);
        if (ref) {
            return varRgb(ref[1], t, mode);
        }
        const nums = (/^(\d+),\s*(\d+),\s*(\d+)$/).exec(v);
        if (nums) {
            return [Number(nums[1]), Number(nums[2]), Number(nums[3])];
        }
        throw new Error(`cannot resolve ${name}: ${v}`);
    }
    const key = themeKey(name.replace(/-rgb$/, ''));
    if (name.endsWith('-rgb') && t[key]) {
        return hexRgb(t[key]).rgb;
    }
    throw new Error(`cannot resolve ${name}`);
}

// A colour value as {rgb, alpha} in one built-in theme. Throws on anything it cannot resolve, so an unexpected
// value fails loudly instead of passing.
function resolve(value: string, t: Theme, mode: Mode): Paint {
    const v = value.trim().toLowerCase();
    if (v === 'white') {
        return {rgb: [255, 255, 255], alpha: 1};
    }
    if (v === 'black') {
        return {rgb: [0, 0, 0], alpha: 1};
    }
    if (['transparent', 'none', 'initial', 'unset'].includes(v)) {
        return {rgb: [0, 0, 0], alpha: 0};
    }
    if ((/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/).test(v)) {
        return hexRgb(v);
    }
    const ref = (/^var\((--[\w-]+)\s*(?:,\s*(.+))?\)$/).exec(v);
    if (ref) {
        const tok = token(ref[1], mode);
        if (tok) {
            return resolve(tok, t, mode);
        }
        const key = themeKey(ref[1]);
        if (t[key]) {
            return hexRgb(t[key]);
        }
        if (ref[2]) {
            return resolve(ref[2], t, mode);
        }
        throw new Error(`cannot resolve ${ref[1]}`);
    }
    const viaVar = (/^rgba?\(var\((--[\w-]+)\)(?:,\s*([\d.]+))?\)$/).exec(v);
    if (viaVar) {
        return {rgb: varRgb(viaVar[1], t, mode), alpha: viaVar[2] === undefined ? 1 : Number(viaVar[2])};
    }
    const fn = (/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/).exec(v);
    if (fn) {
        return {rgb: [Number(fn[1]), Number(fn[2]), Number(fn[3])], alpha: fn[4] === undefined ? 1 : Number(fn[4])};
    }
    throw new Error(`cannot resolve colour "${value}"`);
}

const THEMES = (['sticky_pigeon_light', 'sticky_pigeon_dark'] as const).map((k) => {
    const t = (Preferences.THEMES as unknown as Record<string, Theme>)[k];
    if (!t) {
        throw new Error(`${k} missing from Preferences.THEMES`);
    }
    return [k, t, k.endsWith('dark') ? 'dark' : 'light'] as [string, Theme, Mode];
});

// The painted surface under an element: translucent backgrounds from the element up are stacked until an
// opaque one; if none is opaque up to <html>, the case's surface (panel or app background) is the base.
function surface(el: Element, base: 'panel' | 'app', t: Theme, mode: Mode): RGB {
    const layers: Paint[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
        const w = applied(n)['background-color'];
        if (!w || ['inherit'].includes(w.value.toLowerCase())) {
            continue;
        }
        const p = resolve(w.value, t, mode);
        if (p.alpha === 0) {
            continue;
        }
        layers.push(p);
        if (p.alpha === 1) {
            break;
        }
    }
    let back: RGB = layers.length && layers[layers.length - 1].alpha === 1 ? layers.pop()!.rgb : resolve(base === 'panel' ? 'var(--sp-panel-bg)' : 'var(--sp-app-bg)', t, mode).rgb;
    for (const l of layers.reverse()) {
        back = over(l, back);
    }
    return back;
}

// ---- the representative selectors --------------------------------------------------------------------------
// was: the `-` line of the diff at `at`; keeps: the fill/background/border that sat next to it on --button-bg
// (or --sp-primary) and must still win on the element.
// paints: the element's own winning background-color, when the case pins it (the app-bar badge box).
type Case = {name: string; at: string; html: string; base: 'panel' | 'app'; keeps: Record<string, string>; paints?: string};

const CASES: Case[] = [
    {
        name: 'app bar: active app icon',
        at: 'components/app_bar/app_bar.scss:127',
        html: '<div class="app-bar"><div class="app-bar__top"><div class="app-bar__icon channel-header__icon--active" data-k="t"></div></div></div>',
        base: 'app',
        keeps: {'background-color': 'rgba(var(--button-bg-rgb), 0.08)'},
    },
    {
        name: 'app bar: icon letter badge',
        at: 'components/app_bar/app_bar.scss:88',
        html: '<div class="app-bar"><div class="app-bar__top"><div class="app-bar__icon"><span data-k="t">A</span></div></div></div>',
        base: 'app',
        keeps: {},
        paints: 'var(--sp-panel-bg)',
    },
    {
        name: 'channel header: active toggle icon',
        at: 'sass/components/_channel-header__icon.scss:54',
        html: '<div class="channel-header" id="channel-header"><button class="channel-header__icon channel-header__icon--active" data-k="t"></button></div>',
        base: 'panel',
        keeps: {fill: 'var(--button-bg)'},
    },
    {
        name: 'reaction: own (reacted) count',
        at: 'components/post_view/reaction/reaction.scss:99',
        html: '<div class="post"><button class="Reaction Reaction--reacted" data-k="own"><span class="Reaction__number"><span class="Reaction__number--display" data-k="t">2</span></span></button></div>',
        base: 'panel',
        keeps: {},
    },
    {
        name: 'post action: active',
        at: 'sass/components/_post.scss:351',
        html: '<div class="post"><div class="post-body__actions"><button class="post-action post-action--active" data-k="t"></button></div></div>',
        base: 'panel',
        keeps: {'background-color': 'rgba(var(--button-bg-rgb), 0.08)'},
    },
    {
        name: 'search: type badge in the focused box',
        at: 'sass/components/_search.scss:213',
        html: '<form class="search__form pseudo-focus-within"><div class="searchTypeBadge" data-k="t">Messages</div></form>',
        base: 'panel',
        keeps: {'background-color': 'rgba(var(--button-bg-rgb), 0.08)'},
    },
    {
        name: 'emoji picker: active custom tab',
        at: 'sass/components/_emoji-picker-tabs.scss:35',
        html: '<div class="emoji-picker"><ul><li class="custom-emoji-tab active"><a><div data-k="t">tab</div></a></li></ul></div>',
        base: 'panel',
        keeps: {fill: 'var(--button-bg)'},
    },
    {
        name: '.color--link',
        at: 'sass/base/_typography.scss:31',
        html: '<div class="app__content"><span class="color--link" data-k="t">link</span></div>',
        base: 'panel',
        keeps: {},
    },
    {
        name: 'modal: team selector filter control',
        at: 'sass/components/_modal.scss:1142',
        html: '<div class="modal team-selector-modal"><div class="modal-dialog"><div class="modal-content"><button class="filter-control" data-k="t">Filters</button></div></div></div>',
        base: 'panel',
        keeps: {},
    },
    {
        name: 'admin console: discard-changes modal secondary button',
        at: 'sass/routes/_admin-console.scss:1139',
        html: '<div class="modal discard-changes-modal"><div class="modal-dialog"><div class="modal-content"><button class="btn btn-default" data-k="t">Cancel</button></div></div></div>',
        base: 'panel',
        keeps: {},
    },
    {
        name: 'composer: link in the WYSIWYG editor',
        at: 'components/advanced_text_editor/wysiwyg_editor/wysiwyg_editor.scss:153',
        html: '<div class="AdvancedTextEditor"><div class="WysiwygEditor"><div class="ProseMirror"><p><a href="#x" data-k="t">link</a></p></div></div></div>',
        base: 'panel',
        keeps: {},
    },
    {
        name: 'drafts: active tab count badge',
        at: 'components/drafts/drafts_and_schedule_posts.scss:58',
        html: '<div class="Drafts"><div id="draft_tabs"><ul class="nav nav-tabs"><li class="drafts_tab active"><a><span class="badge" data-k="t">3</span></a></li></ul></div></div>',
        base: 'panel',
        keeps: {'background-color': 'rgba(var(--button-bg-rgb), 0.08)'},
    },
    {
        name: 'sidebar-right: pressed channel title',
        at: 'sass/layout/_sidebar-right.scss:179',
        html: '<div class="sidebar--right"><button class="sidebar--right__title__channel pseudo-active" data-k="t">Town Square</button></div>',
        base: 'panel',
        keeps: {'background-color': 'rgba(var(--button-bg-rgb), 0.08)'},
    },
    {
        name: 'help page: link in a section (fallback form, fix round 1)',
        at: 'components/help/help.scss:82',
        html: '<div class="Help"><div class="Help__section"><p><a href="#x" data-k="t">Learn more</a></p></div></div>',
        base: 'panel',
        keeps: {},
    },
    {
        name: 'search: different-team selector button (fallback form, fix round 1)',
        at: 'components/new_search/select_team.scss:27',
        html: '<div class="search__form"><button class="search-teams-selector-menu-button search-teams-selector-menu-button__different-team" data-k="t">Team</button></div>',
        base: 'panel',
        keeps: {'background-color': 'var(--button-bg-8, rgba(28, 88, 217, 0.08))'},
    },
];

// The reacted pill keeps its fill and its --sp-primary border.
const OWN_REACTION_KEEPS = {'background-color': 'rgba(var(--button-bg-rgb), 0.08)', 'border-color': 'var(--sp-primary)'};

function mount(html: string, mode: Mode): Record<string, Element> {
    document.documentElement.setAttribute('data-sp-theme', mode);
    document.body.className = 'app__body';
    document.body.innerHTML = `<div id="root"><div class="channel-view">${html}</div></div>`;
    const out: Record<string, Element> = {};
    document.querySelectorAll('[data-k]').forEach((e) => {
        out[e.getAttribute('data-k')!] = e;
    });
    return out;
}

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
    document.documentElement.removeAttribute('data-sp-theme');
});

describe('3b.7.29 edge: compiled cascade, representative selectors, both themes', () => {
    test('every case points at a swept line', () => {
        const swept = new Set(CHANGES.map(at));
        expect(CASES.filter((c) => !swept.has(c.at)).map((c) => c.at)).toEqual([]);
    });

    describe.each(THEMES)('%s', (_, theme, mode) => {
        test.each(CASES.map((c) => [c.name, c]))('%s: winning color is var(--sp-link)', (name, c) => {
            const el = mount((c as Case).html, mode).t;
            expect(textColor(el).value).toBe(LINK);
        });

        test.each(CASES.map((c) => [c.name, c]))('%s: at least 4.5:1 on the surface it sits on', (name, c) => {
            const el = mount((c as Case).html, mode).t;
            const fg = resolve(textColor(el).value, theme, mode);
            const back = surface(el, (c as Case).base, theme, mode);
            const ratio = contrast(over(fg, back), back);
            expect(Math.round(ratio * 100) / 100).toBeGreaterThanOrEqual(4.5);
        });

        test.each(CASES.filter((c) => Object.keys(c.keeps).length).map((c) => [c.name, c]))('%s: the fill/background next to it stays on --button-bg', (name, c) => {
            const el = mount((c as Case).html, mode).t;
            const won = applied(el);
            for (const [prop, value] of Object.entries((c as Case).keeps)) {
                expect([prop, won[prop]?.value]).toEqual([prop, value]);
            }
        });

        test.each(CASES.filter((c) => c.paints).map((c) => [c.name, c]))('%s: paints its own box, so the text sits on it', (name, c) => {
            const el = mount((c as Case).html, mode).t;
            const won = applied(el);
            expect(won['background-color']?.value).toBe((c as Case).paints);
            const back = resolve((c as Case).paints!, theme, mode);
            expect(back.alpha).toBe(1);
            expect(surface(el, (c as Case).base, theme, mode)).toEqual(back.rgb);
            const ratio = contrast(over(resolve(LINK, theme, mode), back.rgb), back.rgb);
            expect(Math.round(ratio * 100) / 100).toBeGreaterThanOrEqual(4.5);
        });

        test('reaction: the own pill keeps its --button-bg fill and --sp-primary border', () => {
            const won = applied(mount(CASES[3].html, mode).own);
            for (const [prop, value] of Object.entries(OWN_REACTION_KEEPS)) {
                expect([prop, won[prop]?.value]).toEqual([prop, value]);
            }
        });

        test('none of the cases still wins an old text colour', () => {
            const old = CASES.map((c) => [c.name, textColor(mount(c.html, mode).t).value]).filter(([, v]) => (/--button-bg\)|--sp-primary\)/).test(v));
            expect(old).toEqual([]);
        });
    });

    test('the fixture agrees with the cases: each case line was an old text colour', () => {
        for (const c of CASES) {
            const [file, line] = c.at.split(':');
            const ch = CHANGES.find((x) => x.file === file && x.line === Number(line))!;
            expect([c.at, wasOldText(ch.before)]).toEqual([c.at, true]);
        }
    });
});

// 3b.8.5: TSX/TS guard. Styled strings and style objects must not paint TEXT with the primary fill colour.
describe('3b.8.5 TSX guard: no primary colour as text in ts/tsx strings', () => {
    // `color:` as a word (not `-color:`), value exactly one of the four primary forms.
    const TSX_FILL_AS_TEXT = /^(?!\s*(?:\/\/|\/\*|\*)).*?(?<![\w-])color\s*:\s*(?:['"`]?(?:var\(\s*--(?:button-bg|sp-primary)\s*[,)]|rgba?\(\s*var\(\s*--button-bg(?:-rgb)?\s*\)\s*(?:,\s*(?:1(?:\.0+)?|100%)\s*)?\))|\$\{[^}]*['"]var\(\s*--(?:button-bg|sp-primary)\s*[,)])/i;

    function tsFiles(dir: string): string[] {
        return fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) {
                return e.name === 'node_modules' ? [] : tsFiles(full);
            }
            return ((/\.tsx?$/).test(e.name) && !(/\.test\.tsx?$/).test(e.name) && !e.name.endsWith('.d.ts')) ? [full] : [];
        });
    }

    test.each([
        'color: var(--button-bg);',
        '    color: var(--button-bg) !important;',
        'color: var(--sp-primary);',
        'color: rgb(var(--button-bg));',
        'color: rgb(var(--button-bg-rgb)) !important;',
        "{color: 'var(--button-bg)'}",
        'COLOR: var(--button-bg);',
        'color: RGBA(var(--button-bg-rgb), 1);',
        'color: rgba(var(--button-bg-rgb), 1.0);',
        'color: rgba(var(--button-bg-rgb), 100%);',
        'color: RGB(var(--button-bg-rgb));',
        'color: var(--button-bg, #1c58d9);',
        // eslint-disable-next-line no-template-curly-in-string
        "color: ${(props: any) => (props.notified ? 'var(--online-indicator)' : 'var(--button-bg)')};",
        // eslint-disable-next-line no-template-curly-in-string
        'color: ${(p) => (p.x ? "var(--sp-primary)" : "red")};',
    ])('planted positive is caught: %s', (line) => {
        expect(TSX_FILL_AS_TEXT.test(line)).toBe(true);
    });

    test.each([
        'background-color: var(--button-bg);',
        'border-color: var(--button-bg);',
        "color='var(--button-bg)'",
        'color: var(--sp-link);',
        'color: var(--button-color);',
        'color: rgba(var(--button-bg-rgb), 0.99);',
        'color: rgba(var(--button-bg-rgb), 50%);',
        "color={'var(--button-bg)'}",
        '// color: var(--button-bg);',
        ' * color: var(--button-bg);',
        // eslint-disable-next-line no-template-curly-in-string
        "color: ${(p) => (p.x ? 'var(--online-indicator)' : 'var(--sp-link)')};",
    ])('planted negative is ignored: %s', (line) => {
        expect(TSX_FILL_AS_TEXT.test(line)).toBe(false);
    });

    test('no non-test ts/tsx file under src paints text with the primary colour', () => {
        const hits: string[] = [];
        for (const file of tsFiles(srcDir)) {
            fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((l, n) => {
                if (TSX_FILL_AS_TEXT.test(l)) {
                    hits.push(`${path.relative(srcDir, file)}:${n + 1}: ${l.trim()}`);
                }
            });
        }
        expect(hits).toEqual([]);
    });
});
