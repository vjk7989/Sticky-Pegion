// H17: reading can be confirmed only on the official version.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const body = (src, head) => {
    const i = src.indexOf(head);
    if (i < 0) {
        return '';
    }
    const j = src.indexOf('\n}\n', i);
    return src.slice(i, j < 0 ? src.length : j);
};
const code = (s) => s.replace(/\/\/.*$/gm, '');
// order: every part is present and each comes after the one before it.
const order = (s, ...parts) => {
    let at = -1;
    return parts.every((p) => {
        at = s.indexOf(p, at + 1);
        return at >= 0;
    });
};

const st = code(nl('workbench/server/store/doc_control.go'));
const sign = body(st, 'func (s *Store) SignDocRelease(');
expect(order(sign, 'r, err := lockDocRelease(', 'wanted := "review"\n\tif decision == "read" {\n\t\twanted = "effective"\n\t}', 'if r.Status != wanted {\n\t\treturn nil, fmt.Errorf(', 'INSERT INTO wb_doc_signoffs'), 'a reading is not tied to the effective status, read under the lock');
expect(st.includes("WHEN r.status = 'effective' AND NOT EXISTS (SELECT 1 FROM wb_doc_signoffs s WHERE s.release_id = r.id AND s.role = 'reader' AND s.user_id = $1) THEN 'read'"), "MyAction asks to read outside 'effective'");
const bar = nl('webapp/workbench/src/components/doc_control.tsx');
expect((bar.match(/signDocRelease\(shown\.id, 'read'\)/g) || []).length === 1 && bar.includes("{shown.my_action === 'read' && button('I have read and understood this version', () => act(() => signDocRelease(shown.id, 'read')), !text, true)}"), 'the reading button is not limited to my_action read with the text loaded');
done('H17 read only when effective');
