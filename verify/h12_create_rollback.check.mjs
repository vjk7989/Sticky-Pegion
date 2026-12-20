// H12: handleCreateRoom creates the channel, then the room row. If the row write fails it deletes
// that channel and returns before rooms_changed is published; the event goes out only on success.
import {expect, done, read} from './lib.mjs';

const api = read('workbench/server/api_rooms.go');
const m = (/\nfunc \(p \*Plugin\) handleCreateRoom\([\s\S]*?\n\}/).exec(api);
expect(m, 'handleCreateRoom not found');
const body = m ? m[0] : '';
const mk = body.indexOf('p.API.CreateChannel(');
const head = 'if err := p.rooms.CreateRoom(r.Context(), room); err != nil {';
const start = body.indexOf(head);
const branch = start >= 0 ? (/^[\s\S]*?\n\t\}\n/).exec(body.slice(start)) : null;
const end = branch ? start + branch[0].length : -1;
const text = branch ? branch[0] : '';
const pub = body.indexOf('p.publishToTeam("rooms_changed"');
expect(mk >= 0, 'handleCreateRoom does not create the room channel');
expect(start > mk, 'handleCreateRoom does not write the room after creating the channel');
expect((/\bp\.API\.DeleteChannel\(ch\.Id\)/).test(text), 'the CreateRoom failure branch does not delete the new channel');
expect((/\n\t\treturn\n\t\}\n$/).test(text), 'the CreateRoom failure branch does not return');
expect(!text.includes('publishToTeam'), 'the CreateRoom failure branch publishes an event');
expect(pub > end && end > 0, 'rooms_changed is published before or without the room write succeeding');
expect(body.split('publishToTeam(').length === 2, 'handleCreateRoom publishes more than one event');
done('H12 room create rollback');
