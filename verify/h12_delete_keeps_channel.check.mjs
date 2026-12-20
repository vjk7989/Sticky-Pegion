// H12: deleting a room removes only its wb_rooms row; its channel is never deleted, archived or
// changed. The only DeleteChannel in the rooms API is the create-rollback in handleCreateRoom.
import {expect, done, read} from './lib.mjs';

const api = read('workbench/server/api_rooms.go');
const channelWrite = /\bp\.API\.(DeleteChannel|UpdateChannel|PatchChannel|RemoveUserFromChannel|UpdateChannelMemberRoles)\(/g;
const writes = [...api.matchAll(channelWrite)];
expect(writes.length === 1, `api_rooms.go has ${writes.length} channel-changing API calls, want 1 (the create rollback)`);
const create = (/\nfunc \(p \*Plugin\) handleCreateRoom\([\s\S]*?\n\}/).exec(api);
const rollback = create && (/if err := p\.rooms\.CreateRoom\(r\.Context\(\), room\); err != nil \{[\s\S]*?\n\t\}/).exec(create[0]);
expect(rollback && (/\bp\.API\.DeleteChannel\(ch\.Id\)/).test(rollback[0]), 'DeleteChannel is not inside the CreateRoom failure branch of handleCreateRoom');

const del = (/\nfunc \(p \*Plugin\) handleDeleteRoom\([\s\S]*?\n\}/).exec(api);
expect(del, 'handleDeleteRoom not found');
if (del) {
    expect(!(/\bp\.API\./).test(del[0]), 'handleDeleteRoom calls the plugin API (a channel could be changed)');
    expect((/\bp\.rooms\.DeleteRoom\(r\.Context\(\), id\)/).test(del[0]), 'handleDeleteRoom does not delete the room row');
}

const st = read('workbench/server/store/rooms.go');
expect(!(/\b(Channels|ChannelMembers|PublicChannels)\b/).test(st), 'store/rooms.go touches a Mattermost channel table');
const sdel = (/\nfunc \(s \*Store\) DeleteRoom\([\s\S]*?\n\}/).exec(st);
expect(sdel, 'store DeleteRoom not found');
if (sdel) {
    const stmts = [...sdel[0].matchAll(/`([^`]*)`/g)].map((m) => m[1]);
    expect(stmts.length === 1 && stmts[0] === 'DELETE FROM wb_rooms WHERE id = $1', `store DeleteRoom runs ${JSON.stringify(stmts)}, want only DELETE FROM wb_rooms WHERE id = $1`);
}
done('H12 room delete keeps channel');
