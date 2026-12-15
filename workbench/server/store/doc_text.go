package store

import (
	"encoding/json"
	"net/url"
	"regexp"
	"strings"
)

const (
	maxDocBytes    = 1 << 20
	maxDocDepth    = 100
	maxDocLinkIDs  = 50
	docLinkMarker  = "/docs?"
	docLinkIDParam = "doc"
)

var docIDRe = regexp.MustCompile(`^[a-z0-9]{26}$`)

// DocText is what the server derives from a ProseMirror document at save time.
// Text feeds search; RefText leaves out code (for issue keys and mentions);
// LinkedDocIDs are the docs linked through link marks, first-seen order.
type DocText struct {
	Text         string
	RefText      string
	LinkedDocIDs []string
}

// ExtractDoc validates a ProseMirror JSON document and extracts its text. The
// input must be a JSON object of type "doc", at most 1 MiB and 100 levels
// deep; anything else is ErrInvalid. Every node with a content array adds a
// newline after its children (the root doc excluded), and a hardBreak adds one.
func ExtractDoc(raw json.RawMessage) (DocText, error) {
	if len(raw) > maxDocBytes {
		return DocText{}, invalid("content", "must be at most 1 MiB")
	}
	var root map[string]any
	if err := json.Unmarshal(raw, &root); err != nil || root == nil {
		return DocText{}, invalid("content", "must be a JSON object")
	}
	if t, _ := root["type"].(string); t != "doc" {
		return DocText{}, invalid("content", `must have type "doc"`)
	}
	w := &docWalker{seen: map[string]bool{}, ids: []string{}}
	if err := w.node(root, 1, true); err != nil {
		return DocText{}, err
	}
	out := DocText{Text: w.text.String(), RefText: string(w.ref), LinkedDocIDs: w.ids}
	if err := validText("content", out.Text); err != nil {
		return DocText{}, err
	}
	return out, nil
}

type docWalker struct {
	text strings.Builder
	ref  []byte
	ids  []string
	seen map[string]bool
}

func (w *docWalker) node(n map[string]any, depth int, root bool) error {
	if depth > maxDocDepth {
		return invalid("content", "is nested too deeply")
	}
	typ, _ := n["type"].(string)
	var codeMark bool
	if marks, ok := n["marks"]; ok {
		list, ok := marks.([]any)
		if !ok {
			return invalid("content", "marks must be an array")
		}
		for _, m := range list {
			mark, ok := m.(map[string]any)
			if !ok {
				return invalid("content", "marks must be objects")
			}
			switch mt, _ := mark["type"].(string); mt {
			case "code":
				codeMark = true
			case "link":
				w.link(mark)
			}
		}
	}
	switch typ {
	case "text":
		s, ok := n["text"].(string)
		if !ok {
			return invalid("content", "text nodes need a text string")
		}
		w.text.WriteString(s)
		if !codeMark {
			w.ref = append(w.ref, s...)
		}
		return nil
	case "hardBreak":
		w.text.WriteByte('\n')
		w.ref = append(w.ref, '\n')
	}
	c, ok := n["content"]
	if !ok {
		return nil
	}
	kids, ok := c.([]any)
	if !ok {
		return invalid("content", "content must be an array")
	}
	// Code blocks stay in Text but are left out of RefText.
	if typ == "codeBlock" {
		refLen := len(w.ref)
		if err := w.children(kids, depth); err != nil {
			return err
		}
		w.ref = w.ref[:refLen]
	} else if err := w.children(kids, depth); err != nil {
		return err
	}
	if !root {
		w.text.WriteByte('\n')
		if typ != "codeBlock" {
			w.ref = append(w.ref, '\n')
		}
	}
	return nil
}

func (w *docWalker) children(kids []any, depth int) error {
	for _, k := range kids {
		kn, ok := k.(map[string]any)
		if !ok {
			return invalid("content", "content must hold objects")
		}
		if err := w.node(kn, depth+1, false); err != nil {
			return err
		}
	}
	return nil
}

// link records the doc id of a link mark whose href points at /docs?doc=<id>.
func (w *docWalker) link(mark map[string]any) {
	attrs, _ := mark["attrs"].(map[string]any)
	href, _ := attrs["href"].(string)
	i := strings.Index(href, docLinkMarker)
	if i < 0 || len(w.ids) >= maxDocLinkIDs {
		return
	}
	q := href[i+len(docLinkMarker):]
	if h := strings.IndexByte(q, '#'); h >= 0 {
		q = q[:h]
	}
	vals, _ := url.ParseQuery(q) // partial results on a malformed query are fine
	id := vals.Get(docLinkIDParam)
	if docIDRe.MatchString(id) && !w.seen[id] {
		w.seen[id] = true
		w.ids = append(w.ids, id)
	}
}
