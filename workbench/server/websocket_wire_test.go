package main

import (
	"bytes"
	"encoding/gob"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// The plugin RPC gob-encodes the payload; an unregistered struct fails the
// encode (and in production corrupted the RPC connection).
func TestWirePayloadIsGobEncodable(t *testing.T) {
	gob.Register(map[string]any{})
	in := map[string]any{"issue": &store.Issue{ID: "a", Title: "t"}, "project": &store.Project{ID: "p"}, "issue_id": "a"}
	require.Error(t, gob.NewEncoder(&bytes.Buffer{}).Encode(in), "raw structs are not encodable")

	out := wirePayload(in)
	require.NoError(t, gob.NewEncoder(&bytes.Buffer{}).Encode(out))
	require.Equal(t, "a", out["issue"].(map[string]any)["id"])
	require.Equal(t, "a", out["issue_id"])
}
