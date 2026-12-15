package main

import (
	"bytes"
	"encoding/gob"
	"math"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

func init() {
	// Mirrors the plugin RPC, which registers the generic containers.
	gob.Register(map[string]any{})
	gob.Register([]any{})
}

func gobErr(v any) error {
	return gob.NewEncoder(&bytes.Buffer{}).Encode(v)
}

func TestWireEdgeNilAndEmpty(t *testing.T) {
	assert.Nil(t, wirePayload(nil))

	out := wirePayload(map[string]any{})
	require.NotNil(t, out, "empty map stays a non-nil empty map")
	assert.Empty(t, out)
	require.NoError(t, gobErr(out))
}

func TestWireEdgePassthroughUnchanged(t *testing.T) {
	inner := map[string]any{"a": "b"}
	list := []any{"x", 1.5}
	in := map[string]any{
		"s": "str", "b": true, "i": 7, "i64": int64(-3), "f": 2.5,
		"nil": nil, "m": inner, "l": list,
	}
	out := wirePayload(in)
	// The whole payload goes through JSON: values are equal, integers become float64.
	want := map[string]any{
		"s": "str", "b": true, "i": float64(7), "i64": float64(-3), "f": 2.5,
		"nil": nil, "m": inner, "l": list,
	}
	assert.Equal(t, want, out)
	assert.IsType(t, float64(0), out["i"])
	assert.IsType(t, float64(0), out["i64"])
	require.NoError(t, gobErr(out))
	// The input map is not mutated.
	assert.Equal(t, "str", in["s"])
}

func TestWireEdgeStructAndPointerUseJSONTags(t *testing.T) {
	issue := store.Issue{ID: "a", ProjectID: "p", Number: 4, Title: "t", Priority: 2, SortOrder: 1.5, CreateAt: 1700000000000}
	out := wirePayload(map[string]any{"ptr": &issue, "val": issue})
	for _, k := range []string{"ptr", "val"} {
		m, ok := out[k].(map[string]any)
		require.True(t, ok, k)
		assert.Equal(t, "a", m["id"], k)
		assert.Equal(t, "p", m["project_id"], k)
		assert.Equal(t, "t", m["title"], k)
		assert.NotContains(t, m, "ID", "Go field names must not leak")
		// Number type change: int/int64 fields come back as float64.
		assert.Equal(t, float64(4), m["number"], k)
		assert.Equal(t, float64(2), m["priority"], k)
		assert.Equal(t, float64(1700000000000), m["create_at"], k)
	}
	require.NoError(t, gobErr(out))
}

func TestWireEdgeTypedNilPointer(t *testing.T) {
	var issue *store.Issue
	out := wirePayload(map[string]any{"issue": issue})
	require.Contains(t, out, "issue")
	assert.Nil(t, out["issue"])
	require.NoError(t, gobErr(out))
}

func TestWireEdgeUnmarshalableValueBecomesNil(t *testing.T) {
	in := map[string]any{
		"ch":   make(chan int),
		"fn":   func() {},
		"cplx": complex(1, 2),
		"keep": "yes",
		"st":   struct{ C chan int }{C: make(chan int)},
	}
	out := wirePayload(in)
	for _, k := range []string{"ch", "fn", "cplx", "st"} {
		require.Contains(t, out, k, "key is kept")
		assert.Nil(t, out[k], k)
	}
	assert.Equal(t, "yes", out["keep"])
	require.NoError(t, gobErr(out))
}

// Structs nested inside map[string]any and []any are converted too, so the
// payload is gob-encodable.
func TestWireEdgeNestedStructInsideGenericMapIsConverted(t *testing.T) {
	nested := map[string]any{"issue": &store.Issue{ID: "a"}}
	out := wirePayload(map[string]any{"wrap": nested})
	inner, isMap := out["wrap"].(map[string]any)["issue"].(map[string]any)
	require.True(t, isMap, "nested struct became a generic map")
	assert.Equal(t, "a", inner["id"])
	require.NoError(t, gobErr(out))

	list := []any{&store.Issue{ID: "b"}}
	out = wirePayload(map[string]any{"list": list})
	assert.Equal(t, "b", out["list"].([]any)[0].(map[string]any)["id"])
	require.NoError(t, gobErr(out))
}

func TestWireEdgeTypedSlicesBecomeGenericLists(t *testing.T) {
	issues := []*store.Issue{{ID: "a"}, {ID: "b"}}
	out := wirePayload(map[string]any{
		"strs":   []string{"x", "y"},
		"issues": issues,
		"empty":  []string{},
		"nilsl":  []string(nil),
		"bytes":  []byte("hi"),
	})
	assert.Equal(t, []any{"x", "y"}, out["strs"])
	got, ok := out["issues"].([]any)
	require.True(t, ok)
	require.Len(t, got, 2)
	assert.Equal(t, "b", got[1].(map[string]any)["id"])
	assert.Equal(t, []any{}, out["empty"])
	assert.Nil(t, out["nilsl"], "nil slice marshals to null")
	// []byte goes through JSON as base64 text.
	assert.Equal(t, "aGk=", out["bytes"])
	require.NoError(t, gobErr(out))
}

func TestWireEdgeOtherNumericTypesBecomeFloat64(t *testing.T) {
	out := wirePayload(map[string]any{
		"i32": int32(5), "u": uint(6), "f32": float32(1.5), "u8": uint8(9), "i16": int16(-2),
	})
	assert.Equal(t, float64(5), out["i32"])
	assert.Equal(t, float64(6), out["u"])
	assert.Equal(t, float64(1.5), out["f32"])
	assert.Equal(t, float64(9), out["u8"])
	assert.Equal(t, float64(-2), out["i16"])
	require.NoError(t, gobErr(out))
}

func TestWireEdgeTimeBecomesRFC3339String(t *testing.T) {
	ts := time.Date(2026, 12, 15, 10, 30, 0, 0, time.UTC)
	out := wirePayload(map[string]any{"t": ts})
	assert.Equal(t, "2026-12-15T10:30:00Z", out["t"])
	require.NoError(t, gobErr(out))
}

func TestWireEdgeNaN(t *testing.T) {
	// A top-level float64 NaN is a passthrough type: kept as is (gob handles it).
	out := wirePayload(map[string]any{"nan": math.NaN()})
	assert.True(t, math.IsNaN(out["nan"].(float64)))
	require.NoError(t, gobErr(out))

	// NaN behind a converted type fails json.Marshal: the value becomes nil.
	out = wirePayload(map[string]any{
		"f32":   float32(math.NaN()),
		"inf":   struct{ F float64 }{F: math.Inf(1)},
		"other": "kept",
	})
	assert.Nil(t, out["f32"])
	assert.Nil(t, out["inf"])
	assert.Equal(t, "kept", out["other"])
	require.NoError(t, gobErr(out))
}

// FINDING: integers above 2^53 lose precision through JSON's float64, at the
// top level as well as nested.
func TestWireEdgeLargeInt64Precision(t *testing.T) {
	big := int64(1<<53 + 1)
	out := wirePayload(map[string]any{
		"top":   big,
		"issue": &store.Issue{ID: "a", Number: big},
		"u64":   uint64(math.MaxUint64),
	})
	assert.Equal(t, float64(1<<53), out["top"], "top-level int64 is now a rounded float64")
	num := out["issue"].(map[string]any)["number"].(float64)
	assert.NotEqual(t, big, int64(num), "actual: nested int64 > 2^53 loses precision")
	assert.Equal(t, float64(1<<53), num)
	assert.IsType(t, float64(0), out["u64"], "actual: uint64 becomes a rounded float64")
	require.NoError(t, gobErr(out))
}

func TestWireEdgeNonStringKeyMaps(t *testing.T) {
	out := wirePayload(map[string]any{
		"intkeys":  map[int]string{1: "a"},
		"boolkeys": map[bool]string{true: "a"},
		"typed":    map[string]string{"k": "v"},
	})
	assert.Equal(t, map[string]any{"1": "a"}, out["intkeys"])
	assert.Nil(t, out["boolkeys"], "json cannot marshal bool keys")
	assert.Equal(t, map[string]any{"k": "v"}, out["typed"])
	require.NoError(t, gobErr(out))
}

func TestWireEdgePublishToTeamSendsConvertedPayload(t *testing.T) {
	p, api := apiPlugin(t)
	var got map[string]any
	api.On("PublishWebSocketEvent", "issue_created", mock.Anything, mock.MatchedBy(func(b *model.WebsocketBroadcast) bool {
		return b.TeamId == teamID
	})).Run(func(a mock.Arguments) {
		got, _ = a.Get(1).(map[string]any)
	}).Return().Once()

	p.publishToTeam("issue_created", teamID, map[string]any{"issue": &store.Issue{ID: "a", Title: "t"}, "project_id": "p"})

	require.NotNil(t, got)
	m, ok := got["issue"].(map[string]any)
	require.True(t, ok, "the struct was converted before publishing")
	assert.Equal(t, "a", m["id"])
	assert.Equal(t, "p", got["project_id"])
	require.NoError(t, gobErr(got))
	api.AssertExpectations(t)
}

func TestWireEdgePublishToTeamEmptyTeamStillRefused(t *testing.T) {
	for _, id := range []string{"", " \t"} {
		p, api := apiPlugin(t)
		api.On("LogError", "workbench: publishToTeam called without team id", "event", "issue_created").Return().Once()
		p.publishToTeam("issue_created", id, map[string]any{"issue": &store.Issue{ID: "a"}})
		api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
		api.AssertExpectations(t)
	}
}
