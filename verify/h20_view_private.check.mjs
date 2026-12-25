// H20: Someone else's private saved view is never listed, and answers 404 to a delete; a shared one is deleted by its owner or a team admin.
import {expect, done, goFn, goFiles, order, uses, code, nl, FORBID, W} from './lib.mjs';

const S = 'store/tracker_views.go';
expect(goFn(S, 'ListTrackerViews').includes('WHERE project_id = $1 AND (user_id = $2 OR shared) ORDER BY lower(name), id`, projectID, userID)'), 'ListTrackerViews: gives private views of others');
expect(order(goFn(S, 'GetTrackerView'), 'WHERE id = $1 AND (user_id = $2 OR shared)`, id, userID)', 'return nil, notFoundIf(err)'), 'GetTrackerView: finds a private view of someone else');
expect(uses(goFiles(), /(FROM|JOIN|UPDATE) wb_tracker_views/g) === Array(4).fill(S).join(','), 'views are read some other way than list, get, count and delete');
const F = 'api_tracker_views.go';
expect(goFn(F, 'handleListTrackerViews').includes('ListTrackerViews(r.Context(), proj.ID, requestUser(r))'), 'list: not for the signed-in user');
expect(goFn(F, 'handleCreateTrackerView').includes('UserID: requestUser(r)') && goFn(F, 'handleCreateTrackerView').includes('Shared: body.Shared}'), 'create: the owner is not the signed-in user, or a view is shared unasked');
expect(order(goFn(F, 'handleDeleteTrackerView'),
    'p.trackerViews.GetTrackerView(r.Context(), id, requestUser(r))\n\tif err != nil {\n\t\tp.writeStoreError(w, err)\n\t\treturn\n',
    'proj := p.projectAccess(w, r, v.ProjectID)\n\tif proj == nil {\n\t\treturn\n',
    `if v.UserID != requestUser(r) && !p.isTeamAdmin(requestUser(r), proj.TeamID) {\n\t\t${FORBID}`,
    'p.trackerViews.DeleteTrackerView(r.Context(), v.ID)'), 'delete: the right to delete is not checked before the store');
expect(uses(goFiles(), /\.DeleteTrackerView\(/g) === F, 'a view is deleted outside the handler');
const web = code(nl(`${W}/components/saved_views.tsx`));
expect(web.includes('const [shared, setShared] = useState(false);') && web.includes('checked={shared}'), 'saved_views.tsx: a new view is not private by default');
done('H20 view private');
