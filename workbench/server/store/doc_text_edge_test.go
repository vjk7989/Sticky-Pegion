package store

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Edge tests for ExtractDoc (H5.1). Pure function, no DB.

func dtOK(t *testing.T, s string) DocText {
	t.Helper()
	d, err := ExtractDoc(json.RawMessage(s))
	require.NoError(t, err, s)
	return d
}

func dtBad(t *testing.T, name, s string) {
	t.Helper()
	d, err := ExtractDoc(json.RawMessage(s))
	assert.ErrorIs(t, err, ErrInvalid, name)
	assert.Equal(t, DocText{}, d, name)
}

// dtDoc wraps nodes in a root doc.
func dtDoc(nodes ...string) string {
	return `{"type":"doc","content":[` + strings.Join(nodes, ",") + `]}`
}

func dtPara(nodes ...string) string {
	return `{"type":"paragraph","content":[` + strings.Join(nodes, ",") + `]}`
}

func dtText(s string, marks ...string) string {
	b, _ := json.Marshal(s)
	if len(marks) == 0 {
		return `{"type":"text","text":` + string(b) + `}`
	}
	return `{"type":"text","text":` + string(b) + `,"marks":[` + strings.Join(marks, ",") + `]}`
}

func dtLink(href string) string {
	b, _ := json.Marshal(href)
	return `{"type":"link","attrs":{"href":` + string(b) + `}}`
}

func dtID(i int) string { return fmt.Sprintf("%026d", i) }

// dtNest builds a doc whose deepest node is at the given level (root = 1).
func dtNest(levels int) string {
	n := levels - 1
	return `{"type":"doc","content":[` + strings.Repeat(`{"type":"blockquote","content":[`, n-1) +
		`{"type":"blockquote"}` + strings.Repeat(`]}`, n-1) + `]}`
}

// --- limits ---

func TestDtExtractDocDepthBoundary(t *testing.T) {
	dtOK(t, dtNest(100))
	dtBad(t, "depth 101", dtNest(101))
	// a text leaf at level 100 passes, at 101 fails
	leaf := func(levels int) string {
		n := levels - 2
		return `{"type":"doc","content":[` + strings.Repeat(`{"type":"blockquote","content":[`, n) +
			dtText("x") + strings.Repeat(`]}`, n) + `]}`
	}
	assert.Equal(t, "x"+strings.Repeat("\n", 98), dtOK(t, leaf(100)).Text)
	dtBad(t, "text at 101", leaf(101))
}

func TestDtExtractDocDeepNestingNoOverflow(t *testing.T) {
	// 70k object levels is the most that fits in 1 MiB
	const m = 70000
	s := `{"type":"doc","content":[` + strings.Repeat(`{"content":[`, m) + strings.Repeat(`]}`, m) + `]}`
	require.LessOrEqual(t, len(s), maxDocBytes)
	start := time.Now()
	dtBad(t, "70k object levels", s)
	assert.Less(t, time.Since(start), budget(time.Second))

	// 100k nested arrays (not objects) also rejected
	const n = 100000
	a := `{"type":"doc","content":` + strings.Repeat("[", n) + strings.Repeat("]", n) + `}`
	start = time.Now()
	dtBad(t, "100k arrays", a)
	assert.Less(t, time.Since(start), budget(time.Second))
}

func TestDtExtractDocSizeBoundary(t *testing.T) {
	pre, post := `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"`, `"}]}]}`
	fill := strings.Repeat("b", maxDocBytes-len(pre)-len(post))
	s := pre + fill + post
	require.Len(t, s, 1<<20)
	d := dtOK(t, s)
	assert.Equal(t, fill+"\n", d.Text)
	dtBad(t, "1MiB+1", pre+fill+"b"+post)
	// trailing whitespace counts toward the raw size
	dtBad(t, "1MiB + space", s+" ")
}

func TestDtExtractDocManyParagraphsPerf(t *testing.T) {
	p := dtPara(dtText("hello world TSK-1"))
	var b strings.Builder
	b.WriteString(`{"type":"doc","content":[`)
	n := 0
	for b.Len()+len(p)+3 < maxDocBytes {
		if n > 0 {
			b.WriteByte(',')
		}
		b.WriteString(p)
		n++
	}
	b.WriteString(`]}`)
	start := time.Now()
	d := dtOK(t, b.String())
	assert.Less(t, time.Since(start), budget(time.Second))
	assert.Equal(t, n*len("hello world TSK-1\n"), len(d.Text))
	assert.Equal(t, d.Text, d.RefText)
}

// Many code blocks interleaved with text: RefText is truncated after every
// code block, which must not go quadratic.
func TestDtExtractDocManyCodeBlocksPerf(t *testing.T) {
	pair := dtText(strings.Repeat("r", 61)) + `,{"type":"codeBlock","content":[]}`
	var b strings.Builder
	b.WriteString(`{"type":"doc","content":[`)
	n := 0
	for b.Len()+len(pair)+3 < maxDocBytes {
		if n > 0 {
			b.WriteByte(',')
		}
		b.WriteString(pair)
		n++
	}
	b.WriteString(`]}`)
	start := time.Now()
	d := dtOK(t, b.String())
	el := time.Since(start)
	t.Logf("%d code blocks: %v", n, el)
	assert.Less(t, el, budget(time.Second))
	assert.Equal(t, n*61, len(d.RefText))
}

// --- invalid input ---

func TestDtExtractDocInvalidShapes(t *testing.T) {
	cases := map[string]string{
		"type DOC":          `{"type":"DOC"}`,
		"type number":       `{"type":5,"content":[]}`,
		"type missing":      `{"content":[]}`,
		"type null":         `{"type":null}`,
		"type padded":       `{"type":" doc"}`,
		"root array":        `[{"type":"doc"}]`,
		"root string":       `"doc"`,
		"root null":         `null`,
		"root true":         `true`,
		"whitespace only":   `   `,
		"content object":    `{"type":"doc","content":{"type":"text","text":"a"}}`,
		"content string":    `{"type":"doc","content":"a"}`,
		"content null":      `{"type":"doc","content":null}`,
		"content has str":   dtDoc(`"x"`),
		"content has null":  dtDoc(`null`),
		"content has array": dtDoc(`[]`),
		"nested content":    dtDoc(`{"type":"paragraph","content":{}}`),
		"nested null child": dtDoc(dtPara(`null`)),
		"marks object":      dtDoc(`{"type":"text","text":"a","marks":{}}`),
		"marks null":        dtDoc(`{"type":"text","text":"a","marks":null}`),
		"marks has string":  dtDoc(`{"type":"text","text":"a","marks":[{"type":"bold"},"code"]}`),
		"marks has null":    dtDoc(`{"type":"text","text":"a","marks":[null]}`),
		"marks on para":     dtDoc(`{"type":"paragraph","marks":[1],"content":[]}`),
		"text number":       dtDoc(`{"type":"text","text":1}`),
		"text null":         dtDoc(`{"type":"text","text":null}`),
		"text array":        dtDoc(`{"type":"text","text":["a"]}`),
		"text missing":      dtDoc(`{"type":"text"}`),
		"trailing object":   `{"type":"doc"}{}`,
		"trailing garbage":  `{"type":"doc"}x`,
		"trailing comma":    `{"type":"doc",}`,
		"truncated":         `{"type":"doc","content":[`,
		"invalid escape":    dtDoc(`{"type":"text","text":"\q"}`),
		"nul escape":        dtDoc(`{"type":"text","text":"\u0000"}`),
		"nul in middle":     dtDoc(dtPara(`{"type":"text","text":"ok\u0000ok"}`)),
		"nul in code":       dtDoc(`{"type":"codeBlock","content":[{"type":"text","text":"\u0000"}]}`),
		"nul in code mark":  dtDoc(`{"type":"text","text":"\u0000","marks":[{"type":"code"}]}`),
		"raw ctrl in str":   "{\"type\":\"doc\",\"content\":[{\"type\":\"text\",\"text\":\"a\x01\"}]}",
	}
	for name, s := range cases {
		dtBad(t, name, s)
	}
	_, err := ExtractDoc(json.RawMessage{})
	assert.ErrorIs(t, err, ErrInvalid)
}

// Root-level checks that are tolerated: unknown keys, attrs, marks on root,
// a text key on non-text nodes, leading/trailing whitespace.
func TestDtExtractDocTolerated(t *testing.T) {
	assert.Equal(t, "", dtOK(t, "  \n{\"type\":\"doc\"}\n\t").Text)
	assert.Equal(t, "", dtOK(t, `{"type":"doc","attrs":{"x":1},"extra":[1,2]}`).Text)
	// text on a non-text node is ignored
	assert.Equal(t, "", dtOK(t, dtDoc(`{"type":"paragraph","text":"hidden"}`)).Text)
	// a child with no type or a non-string type is walked as an unknown node
	assert.Equal(t, "a\n", dtOK(t, dtDoc(`{"content":[`+dtText("a")+`]}`)).Text)
	assert.Equal(t, "a\n", dtOK(t, dtDoc(`{"type":7,"content":[`+dtText("a")+`]}`)).Text)
	// a node of type "doc" below the root is not the root: it adds "\n"
	assert.Equal(t, "a\n", dtOK(t, dtDoc(`{"type":"doc","content":[`+dtText("a")+`]}`)).Text)
	// empty text string is fine
	assert.Equal(t, "", dtOK(t, dtDoc(dtText(""))).Text)
}

// Go's encoding/json keeps the last value of a duplicate key.
func TestDtExtractDocDuplicateKeys(t *testing.T) {
	dtBad(t, "doc then x", `{"type":"doc","type":"x"}`)
	assert.Equal(t, "", dtOK(t, `{"type":"x","type":"doc"}`).Text)
	// duplicate text key: last wins
	assert.Equal(t, "second", dtOK(t, dtDoc(`{"type":"text","text":"first","text":"second"}`)).Text)
	// duplicate content key: last wins
	assert.Equal(t, "b\n", dtOK(t, dtDoc(`{"type":"paragraph","content":"bad","content":[`+dtText("b")+`]}`)).Text)
}

// --- unicode ---

func TestDtExtractDocUnicode(t *testing.T) {
	d := dtOK(t, dtDoc(`{"type":"text","text":"😀 é"}`))
	assert.Equal(t, "\U0001F600 é", d.Text)
	assert.Equal(t, d.Text, d.RefText)

	// a lone surrogate decodes to U+FFFD and passes
	d = dtOK(t, dtDoc(`{"type":"text","text":"a\ud800b"}`))
	assert.Equal(t, "a�b", d.Text)
	d = dtOK(t, dtDoc(`{"type":"text","text":"\udc00"}`))
	assert.Equal(t, "�", d.Text)

	// raw invalid UTF-8 bytes in a string are replaced by U+FFFD
	d = dtOK(t, "{\"type\":\"doc\",\"content\":[{\"type\":\"text\",\"text\":\"x\xffy\"}]}")
	assert.Equal(t, "x�y", d.Text)

	// raw multi-byte text kept as is
	d = dtOK(t, dtDoc(dtText("日本語 TSK-1")))
	assert.Equal(t, "日本語 TSK-1", d.RefText)
}

// --- Text and RefText ---

func TestDtExtractDocStructures(t *testing.T) {
	d := dtOK(t, dtDoc(
		`{"type":"bulletList","content":[{"type":"listItem","content":[`+
			dtPara(dtText("a"))+
			`,{"type":"orderedList","content":[{"type":"listItem","content":[`+dtPara(dtText("b"))+`]}]}`+
			`]}]}`,
		`{"type":"blockquote","content":[`+dtPara(dtText("q"))+`]}`,
		`{"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","content":[`+dtPara(dtText("c1"))+`]},{"type":"tableCell","content":[`+dtPara(dtText("c2"))+`]}]}]}`,
		`{"type":"weirdWidget","attrs":{"x":1},"content":[`+dtText("w")+`]}`,
	))
	// bulletList>listItem>[p(a), orderedList>listItem>p(b)]
	want := "a\n" + "b\n\n\n" + "\n\n" + // p(b), li, ol close; li, ul close
		"q\n\n" +
		"c1\n\n" + "c2\n\n" + "\n\n" +
		"w\n"
	assert.Equal(t, want, d.Text)
	assert.Equal(t, want, d.RefText)
}

func TestDtExtractDocCodeAndBoldMark(t *testing.T) {
	d := dtOK(t, dtDoc(dtPara(
		dtText("x "),
		dtText("TSK-9", `{"type":"bold"}`, `{"type":"code"}`),
		dtText(" y", `{"type":"italic"}`),
	)))
	assert.Equal(t, "x TSK-9 y\n", d.Text)
	assert.Equal(t, "x  y\n", d.RefText)

	// code mark first, bold second
	d = dtOK(t, dtDoc(dtText("k", `{"type":"code"}`, `{"type":"bold"}`)))
	assert.Equal(t, "k", d.Text)
	assert.Equal(t, "", d.RefText)

	// a mark type "Code" (case) is not a code mark
	d = dtOK(t, dtDoc(dtText("k", `{"type":"Code"}`)))
	assert.Equal(t, "k", d.RefText)
}

func TestDtExtractDocCodeBlockInBlockquote(t *testing.T) {
	d := dtOK(t, dtDoc(`{"type":"blockquote","content":[`+
		dtPara(dtText("before"))+
		`,{"type":"codeBlock","attrs":{"language":"go"},"content":[`+dtText("TSK-3 secret")+`]}`+
		`,`+dtPara(dtText("after"))+
		`]}`))
	assert.Equal(t, "before\nTSK-3 secret\nafter\n\n", d.Text)
	assert.Equal(t, "before\nafter\n\n", d.RefText)
	assert.NotContains(t, d.RefText, "TSK-3")

	// nested codeBlock inside codeBlock: all excluded, Text keeps both
	d = dtOK(t, dtDoc(`{"type":"codeBlock","content":[`+dtText("a")+`,{"type":"codeBlock","content":[`+dtText("b")+`]}]}`, dtPara(dtText("z"))))
	assert.Equal(t, "ab\n\nz\n", d.Text)
	assert.Equal(t, "z\n", d.RefText)

	// codeBlock without content adds nothing
	d = dtOK(t, dtDoc(`{"type":"codeBlock"}`, dtText("t")))
	assert.Equal(t, "t", d.Text)
	assert.Equal(t, "t", d.RefText)
}

func TestDtExtractDocHardBreakInCode(t *testing.T) {
	// hardBreak between two code-marked segments: the break itself stays in RefText
	d := dtOK(t, dtDoc(dtPara(
		dtText("a", `{"type":"code"}`),
		`{"type":"hardBreak","marks":[{"type":"code"}]}`,
		dtText("b", `{"type":"code"}`),
	)))
	assert.Equal(t, "a\nb\n", d.Text)
	assert.Equal(t, "\n\n", d.RefText)

	// hardBreak inside a codeBlock: Text has it, RefText does not
	d = dtOK(t, dtDoc(`{"type":"codeBlock","content":[`+dtText("x")+`,{"type":"hardBreak"},`+dtText("y")+`]}`))
	assert.Equal(t, "x\ny\n", d.Text)
	assert.Equal(t, "", d.RefText)

	// a hardBreak with a content array adds both its "\n" and the trailing one
	d = dtOK(t, dtDoc(`{"type":"hardBreak","content":[]}`))
	assert.Equal(t, "\n\n", d.Text)
}

func TestDtExtractDocIssueKeySplitByMark(t *testing.T) {
	d := dtOK(t, dtDoc(dtPara(dtText("see TS"), dtText("K-1", `{"type":"bold"}`), dtText(" now"))))
	assert.Equal(t, "see TSK-1 now\n", d.RefText)
	assert.Contains(t, d.RefText, "TSK-1")
	// split across a code mark: the code half is dropped, so no key forms
	d = dtOK(t, dtDoc(dtPara(dtText("TS"), dtText("K-1", `{"type":"code"}`))))
	assert.Equal(t, "TS\n", d.RefText)
}

// --- doc links ---

func dtLinksDoc(hrefs ...string) string {
	var nodes []string
	for _, h := range hrefs {
		nodes = append(nodes, dtText("l", dtLink(h)))
	}
	return dtDoc(dtPara(nodes...))
}

func TestDtExtractDocLinkForms(t *testing.T) {
	id := []string{dtID(1), dtID(2), dtID(3), dtID(4), dtID(5)}
	d := dtOK(t, dtLinksDoc(
		"https://host/team/docs?doc="+id[0],
		"/team/docs?doc="+id[1]+"&x=1",
		"/docs?x=1&doc="+id[2],
		"/docs?doc="+id[3]+"#frag",
		"/docs?doc="+id[4]+"&y=2#a?doc=zzzzzzzzzzzzzzzzzzzzzzzzzz",
	))
	assert.Equal(t, id, d.LinkedDocIDs)
}

func TestDtExtractDocLinkQueryEdges(t *testing.T) {
	a, b := dtID(10), dtID(11)

	// doc given twice: first wins
	assert.Equal(t, []string{a}, dtOK(t, dtLinksDoc("/docs?doc="+a+"&doc="+b)).LinkedDocIDs)
	// first value invalid: no fallback to the second
	assert.Empty(t, dtOK(t, dtLinksDoc("/docs?doc=bad&doc="+b)).LinkedDocIDs)

	// URL-encoded id is decoded before the pattern check ("%61" = "a")
	enc := "%61" + strings.Repeat("a", 25)
	assert.Equal(t, []string{strings.Repeat("a", 26)}, dtOK(t, dtLinksDoc("/docs?doc="+enc)).LinkedDocIDs)
	// encoded key name also decodes
	assert.Equal(t, []string{a}, dtOK(t, dtLinksDoc("/docs?%64oc="+a)).LinkedDocIDs)
	// "+" decodes to space, which fails the pattern
	assert.Empty(t, dtOK(t, dtLinksDoc("/docs?doc=+"+a[1:])).LinkedDocIDs)

	// javascript: scheme still yields the id (only the id is used)
	assert.Equal(t, []string{a}, dtOK(t, dtLinksDoc("javascript:/docs?doc="+a)).LinkedDocIDs)

	// "#" before "/docs?": marker found in the fragment, still extracted
	assert.Equal(t, []string{a}, dtOK(t, dtLinksDoc("/x#/docs?doc="+a)).LinkedDocIDs)
	// only the first "/docs?" occurrence is parsed
	assert.Equal(t, []string{a}, dtOK(t, dtLinksDoc("/docs?doc="+a+"&next=/docs?doc="+b)).LinkedDocIDs)
	assert.Empty(t, dtOK(t, dtLinksDoc("/docs?x=1/docs?doc="+b)).LinkedDocIDs)

	// empty and boundary
	assert.Empty(t, dtOK(t, dtLinksDoc("", "/docs?", "/docs?doc=", "/docs?doc", "/DOCS?doc="+a)).LinkedDocIDs)
}

func TestDtExtractDocLinkMarkShapes(t *testing.T) {
	a := dtID(20)
	cases := []string{
		`{"type":"link"}`,
		`{"type":"link","attrs":null}`,
		`{"type":"link","attrs":"x"}`,
		`{"type":"link","attrs":{}}`,
		`{"type":"link","attrs":{"href":42}}`,
		`{"type":"link","attrs":{"href":null}}`,
		`{"type":"link","attrs":{"href":["/docs?doc=` + a + `"]}}`,
		`{"type":"bold","attrs":{"href":"/docs?doc=` + a + `"}}`,
		`{"attrs":{"href":"/docs?doc=` + a + `"}}`,
		`{"type":"Link","attrs":{"href":"/docs?doc=` + a + `"}}`,
	}
	for _, m := range cases {
		d, err := ExtractDoc(json.RawMessage(dtDoc(dtText("t", m))))
		require.NoError(t, err, m)
		assert.Empty(t, d.LinkedDocIDs, m)
		assert.Equal(t, "t", d.Text, m)
	}
	// link mark on a non-text node is still recorded
	d := dtOK(t, dtDoc(`{"type":"paragraph","marks":[`+dtLink("/docs?doc="+a)+`],"content":[]}`))
	assert.Equal(t, []string{a}, d.LinkedDocIDs)
	// link inside a codeBlock is still recorded
	d = dtOK(t, dtDoc(`{"type":"codeBlock","content":[`+dtText("c", dtLink("/docs?doc="+a))+`]}`))
	assert.Equal(t, []string{a}, d.LinkedDocIDs)
}

func TestDtExtractDocLinkCapAndOrder(t *testing.T) {
	var hrefs []string
	// duplicates interleaved: they must not count toward the cap
	for i := 0; i < 51; i++ {
		hrefs = append(hrefs, "/docs?doc="+dtID(100+i))
		hrefs = append(hrefs, "/docs?doc="+dtID(100))
		hrefs = append(hrefs, "/docs?doc=invalid")
	}
	d := dtOK(t, dtLinksDoc(hrefs...))
	require.Len(t, d.LinkedDocIDs, 50)
	for i := 0; i < 50; i++ {
		assert.Equal(t, dtID(100+i), d.LinkedDocIDs[i])
	}
	assert.NotContains(t, d.LinkedDocIDs, dtID(150))

	// exactly 50 distinct: all kept
	hrefs = nil
	for i := 0; i < 50; i++ {
		hrefs = append(hrefs, "/docs?doc="+dtID(200+i))
	}
	assert.Len(t, dtOK(t, dtLinksDoc(hrefs...)).LinkedDocIDs, 50)

	// order follows document order across nesting
	d = dtOK(t, dtDoc(
		`{"type":"blockquote","content":[`+dtPara(dtText("x", dtLink("/docs?doc="+dtID(2))))+`]}`,
		dtText("y", dtLink("/docs?doc="+dtID(1))),
	))
	assert.Equal(t, []string{dtID(2), dtID(1)}, d.LinkedDocIDs)
}

// --- result types ---

func TestDtExtractDocResultTypes(t *testing.T) {
	// no links: LinkedDocIDs is an empty, non-nil slice (marshals as [])
	d := dtOK(t, dtDoc(dtPara(dtText("a"))))
	assert.NotNil(t, d.LinkedDocIDs)
	assert.Empty(t, d.LinkedDocIDs)
	b, err := json.Marshal(d.LinkedDocIDs)
	require.NoError(t, err)
	assert.Equal(t, "[]", string(b))

	// only invalid links: still empty, non-nil
	inv := dtOK(t, dtLinksDoc("/docs?doc=bad")).LinkedDocIDs
	assert.NotNil(t, inv)
	assert.Empty(t, inv)

	// empty paragraph with content: [] gives "\n"
	d = dtOK(t, dtDoc(`{"type":"paragraph","content":[]}`))
	assert.Equal(t, "\n", d.Text)
	assert.Equal(t, "\n", d.RefText)

	// error result is the zero value
	d, err = ExtractDoc(json.RawMessage(`{"type":"doc","content":[` + dtText("a") + `,1]}`))
	require.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, DocText{}, d)
}
