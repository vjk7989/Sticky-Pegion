package main

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

func TestInboxCardItemsAreTeamScoped(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	ixPerms(api)
	kept := &store.InboxItem{ID: "c1", Kind: "card", TeamID: teamID, CardID: "card1", CardTitle: "Lease"}
	fi.items = []*store.InboxItem{kept, {ID: "c2", Kind: "card", TeamID: ibTeam2}, {ID: "c3", Kind: "card"}}

	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	got := ixDecode(t, w.Body.Bytes())
	require.Equal(t, []string{"c1"}, ixIDs(got.Items))
	assert.Equal(t, *kept, got.Items[0])
	assert.Contains(t, w.Body.String(), `"card_id":"card1","card_title":"Lease"`)
}

func TestForwardCardItemLabel(t *testing.T) {
	e := fwdSetup(t, 200, "https://x.example", true)
	go e.p.forwardTelegram("u1", &store.InboxItem{Kind: "card", CardTitle: "Lease"})
	assert.Equal(t, "New card update in Sticky Pigeon\nhttps://x.example", e.sent(t))
}
