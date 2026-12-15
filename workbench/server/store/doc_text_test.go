package store

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func extract(t *testing.T, s string) DocText {
	t.Helper()
	d, err := ExtractDoc(json.RawMessage(s))
	require.NoError(t, err)
	return d
}

func TestExtractDocText(t *testing.T) {
	d := extract(t, `{"type":"doc","content":[
		{"type":"heading","attrs":{"level":1},"content":[{"type":"text","text":"Title TSK-1"}]},
		{"type":"paragraph","content":[
			{"type":"text","text":"a "},
			{"type":"text","text":"run TSK-2","marks":[{"type":"code"}]},
			{"type":"hardBreak"},
			{"type":"text","text":"b","marks":[{"type":"bold"}]}]},
		{"type":"codeBlock","content":[{"type":"text","text":"TSK-3"}]},
		{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"x"}]}]}]}
	]}`)
	assert.Equal(t, "Title TSK-1\na run TSK-2\nb\nTSK-3\nx\n\n\n", d.Text)
	assert.Equal(t, "Title TSK-1\na \nb\nx\n\n\n", d.RefText)
	assert.NotContains(t, d.RefText, "TSK-2")
	assert.NotContains(t, d.RefText, "TSK-3")
	assert.Empty(t, d.LinkedDocIDs)
}

func TestExtractDocEmpty(t *testing.T) {
	for _, s := range []string{`{"type":"doc","content":[]}`, `{"type":"doc"}`} {
		d := extract(t, s)
		assert.Equal(t, "", d.Text, s)
		assert.Equal(t, "", d.RefText, s)
		assert.Empty(t, d.LinkedDocIDs)
	}
	// a paragraph without content (TipTap's empty paragraph) adds nothing
	assert.Equal(t, "", extract(t, `{"type":"doc","content":[{"type":"paragraph"}]}`).Text)
	assert.Equal(t, "\n", extract(t, `{"type":"doc","content":[{"type":"paragraph","content":[]}]}`).Text)
}

func TestExtractDocInvalid(t *testing.T) {
	deep := func(n int) string {
		return `{"type":"doc","content":[` + strings.Repeat(`{"type":"blockquote","content":[`, n) + strings.Repeat(`]}`, n) + `]}`
	}
	cases := map[string]string{
		"array":        `[]`,
		"string":       `"doc"`,
		"number":       `1`,
		"null":         `null`,
		"empty":        ``,
		"bad json":     `{"type":"doc"`,
		"trailing":     `{"type":"doc"} {}`,
		"wrong type":   `{"type":"paragraph"}`,
		"no type":      `{"content":[]}`,
		"type number":  `{"type":1}`,
		"content obj":  `{"type":"doc","content":{}}`,
		"child scalar": `{"type":"doc","content":["x"]}`,
		"text no text": `{"type":"doc","content":[{"type":"text"}]}`,
		"marks scalar": `{"type":"doc","content":[{"type":"text","text":"a","marks":"x"}]}`,
		"mark scalar":  `{"type":"doc","content":[{"type":"text","text":"a","marks":["x"]}]}`,
		"nul":          `{"type":"doc","content":[{"type":"text","text":"a\u0000b"}]}`,
		"too deep":     deep(100),
		"too big":      `{"type":"doc","content":[{"type":"text","text":"` + strings.Repeat("a", 1<<20) + `"}]}`,
	}
	for name, s := range cases {
		_, err := ExtractDoc(json.RawMessage(s))
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	_, err := ExtractDoc(nil)
	assert.ErrorIs(t, err, ErrInvalid)
	// depth boundary: doc is level 1, so 99 nested blockquotes are level 100
	_, err = ExtractDoc(json.RawMessage(deep(99)))
	assert.NoError(t, err)
}

func TestExtractDocSizeBoundary(t *testing.T) {
	pre, post := `{"type":"doc","content":[{"type":"text","text":"`, `"}]}`
	fill := strings.Repeat("a", 1<<20-len(pre)-len(post))
	d := extract(t, pre+fill+post)
	assert.Len(t, d.Text, len(fill))
	_, err := ExtractDoc(json.RawMessage(pre + fill + "a" + post))
	assert.ErrorIs(t, err, ErrInvalid)
}

func link(href string) string {
	return fmt.Sprintf(`{"type":"text","text":"l","marks":[{"type":"link","attrs":{"href":%q}}]}`, href)
}

func TestExtractDocLinks(t *testing.T) {
	id1, id2 := strings.Repeat("a", 26), "abcdefghij0123456789abcdef"
	doc := func(links ...string) string {
		return `{"type":"doc","content":[{"type":"paragraph","content":[` + strings.Join(links, ",") + `]}]}`
	}
	d := extract(t, doc(
		link("/docs?doc="+id1),
		link("https://x.example/plugins/p/docs?ts=1&doc="+id2+"#h"),
		link("/docs?doc="+id1),                  // duplicate
		link("/docs?doc="+id1[:25]),             // too short
		link("/docs?doc="+id1+"a"),              // too long
		link("/docs?doc="+strings.ToUpper(id2)), // uppercase
		link("/docs?doc=aaaaaaaaaaaaaaaaaaaaaaaaa-"),
		link("/doc?doc="+id2), // no /docs?
		link("/docs/"+id2),
		link("/docs?other="+id2),
		link("/docs?%zz&doc="+id2+"&doc=x"), // malformed pair does not hide a valid id
	))
	assert.Equal(t, []string{id1, id2}, d.LinkedDocIDs)

	// non-link marks and missing attrs are ignored
	d = extract(t, `{"type":"doc","content":[{"type":"text","text":"a","marks":[{"type":"link"},{"type":"link","attrs":{"href":5}},{"type":"bold","attrs":{"href":"/docs?doc=`+id1+`"}}]}]}`)
	assert.Empty(t, d.LinkedDocIDs)

	// links inside code marks are still links
	d = extract(t, `{"type":"doc","content":[{"type":"text","text":"a","marks":[{"type":"code"},{"type":"link","attrs":{"href":"/docs?doc=`+id1+`"}}]}]}`)
	assert.Equal(t, []string{id1}, d.LinkedDocIDs)
	assert.Equal(t, "a", d.Text)
	assert.Equal(t, "", d.RefText)
}

func TestExtractDocLinkCap(t *testing.T) {
	var links []string
	for i := 0; i < 60; i++ {
		links = append(links, link(fmt.Sprintf("/docs?doc=%026d", i)))
	}
	d := extract(t, `{"type":"doc","content":[{"type":"paragraph","content":[`+strings.Join(links, ",")+`]}]}`)
	require.Len(t, d.LinkedDocIDs, 50)
	assert.Equal(t, fmt.Sprintf("%026d", 0), d.LinkedDocIDs[0])
	assert.Equal(t, fmt.Sprintf("%026d", 49), d.LinkedDocIDs[49])
}
