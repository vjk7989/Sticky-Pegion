// H12: every office room handler checks team membership before any side effect. List and create
// check the path team; move and delete go through roomAccess, which loads the room and then checks
// the room's own team. No handler touches the store or creates a channel before its team check.
import {expect, done, read} from './lib.mjs';

const f = 'workbench/server/api_rooms.go';
const src = read(f);
const parts = src.split(/^func /m).slice(1);
const gate = /\bp\.(teamAccess|roomAccess)\(/;
const effect = /\bp\.rooms\.\w+\(|\bp\.API\.(CreateChannel|DeleteChannel|UpdateChannel|PatchChannel)\(/;
const seen = [];
for (const part of parts) {
    const m = (/^\(p \*Plugin\) (handle\w+)\(/).exec(part);
    if (!m) {
        continue;
    }
    seen.push(m[1]);
    const g = part.search(gate);
    const s = part.search(effect);
    expect(g >= 0, `${f}: ${m[1]} has no team-membership check`);
    expect(s < 0 || (g >= 0 && g < s), `${f}: ${m[1]} touches the store or a channel before its team check`);
    if (part.includes('mux.Vars(r)["team_id"]')) {
        expect((/\bp\.teamAccess\(w, r, teamID\)/).test(part), `${f}: ${m[1]} does not check the path team`);
    }
    if (part.includes('mux.Vars(r)["room_id"]')) {
        expect((/\bp\.roomAccess\(w, r, id\)/).test(part), `${f}: ${m[1]} does not go through roomAccess`);
        expect(!(/\bp\.rooms\.GetRoom\(/).test(part), `${f}: ${m[1]} loads the room itself instead of through roomAccess`);
    }
}
for (const h of ['handleListRooms', 'handleCreateRoom', 'handleMoveRoom', 'handleDeleteRoom']) {
    expect(seen.includes(h), `${f}: ${h} not found`);
}
const helper = parts.find((x) => x.startsWith('(p *Plugin) roomAccess('));
const ok = helper && (/p\.rooms\.GetRoom\([\s\S]*\bif !p\.teamAccess\(w, r, room\.TeamID\) \{\s*return nil/).test(helper);
expect(ok, 'roomAccess does not check teamAccess on the loaded room\'s team');
done('H12 rooms team gate');
