package main

import (
	"bytes"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

func ghKeyPlugin(t *testing.T) *Plugin {
	p, api := apiPlugin(t)
	api.On("KVGet", "gh_enckey").Return(bytes.Repeat([]byte{7}, 32), nil)
	return p
}

func TestGithubCryptoRoundTrip(t *testing.T) {
	p := ghKeyPlugin(t)
	sealed, err := p.ghSeal("proj1", "token", []byte("ghp_secret"))
	require.NoError(t, err)
	assert.NotContains(t, string(sealed), "ghp_secret")
	plain, err := p.ghOpen("proj1", "token", sealed)
	require.NoError(t, err)
	assert.Equal(t, "ghp_secret", string(plain))
}

func TestGithubCryptoWrongAAD(t *testing.T) {
	p := ghKeyPlugin(t)
	sealed, err := p.ghSeal("proj1", "token", []byte("ghp_secret"))
	require.NoError(t, err)
	_, err = p.ghOpen("proj2", "token", sealed)
	assert.EqualError(t, err, "github: decryption failed")
	_, err = p.ghOpen("proj1", "webhook", sealed)
	assert.EqualError(t, err, "github: decryption failed")
}

func TestGithubCryptoTamperedAndShort(t *testing.T) {
	p := ghKeyPlugin(t)
	sealed, err := p.ghSeal("p", "token", []byte("ghp_secret"))
	require.NoError(t, err)
	for i := range sealed {
		bad := append([]byte(nil), sealed...)
		bad[i] ^= 0xff
		_, err = p.ghOpen("p", "token", bad)
		assert.EqualError(t, err, "github: decryption failed", "byte %d", i)
	}
	_, err = p.ghOpen("p", "token", sealed[:5])
	assert.EqualError(t, err, "github: decryption failed")
	_, err = p.ghOpen("p", "token", nil)
	assert.EqualError(t, err, "github: decryption failed")
	_, err = p.ghOpen("p", "token", sealed[:12])
	assert.EqualError(t, err, "github: decryption failed")
}

func TestGithubCryptoNonceDiffers(t *testing.T) {
	p := ghKeyPlugin(t)
	a, err := p.ghSeal("p", "token", []byte("same"))
	require.NoError(t, err)
	b, err := p.ghSeal("p", "token", []byte("same"))
	require.NoError(t, err)
	assert.NotEqual(t, a, b)
}

func TestGithubCryptoKeyCreatedOnce(t *testing.T) {
	p, api := apiPlugin(t)
	var stored []byte
	api.On("KVGet", "gh_enckey").Return(nil, nil).Once()
	api.On("KVCompareAndSet", "gh_enckey", []byte(nil), mock.MatchedBy(func(k []byte) bool {
		stored = k
		return len(k) == 32
	})).Return(true, nil).Once()
	k, err := p.ghKey()
	require.NoError(t, err)
	assert.Equal(t, stored, k)
}

func TestGithubCryptoLostCAS(t *testing.T) {
	p, api := apiPlugin(t)
	winner := bytes.Repeat([]byte{9}, 32)
	api.On("KVGet", "gh_enckey").Return(nil, nil).Once()
	api.On("KVCompareAndSet", "gh_enckey", []byte(nil), mock.Anything).Return(false, nil).Once()
	api.On("KVGet", "gh_enckey").Return(winner, nil).Once()
	k, err := p.ghKey()
	require.NoError(t, err)
	assert.Equal(t, winner, k)
}

func TestGithubCryptoKVErrorGeneric(t *testing.T) {
	p, api := apiPlugin(t)
	api.On("KVGet", "gh_enckey").Return(nil, model.NewAppError("KVGet", "x", nil, "db password=hunter2", 500))
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	_, err := p.ghSeal("p", "token", []byte("ghp_secret"))
	assert.EqualError(t, err, "github: key unavailable")
	_, err = p.ghOpen("p", "token", make([]byte, 64))
	assert.EqualError(t, err, "github: key unavailable")
}

func TestGithubCryptoNoPlaintextInErrors(t *testing.T) {
	p := ghKeyPlugin(t)
	plain := []byte("ghp_secret")
	sealed, err := p.ghSeal("p", "token", plain)
	require.NoError(t, err)
	_, e1 := p.ghOpen("other", "token", sealed)
	_, e2 := p.ghOpen("p", "token", sealed[:3])
	require.Error(t, e1)
	require.Error(t, e2)
	assert.NotContains(t, e1.Error(), string(plain))
	assert.NotContains(t, e2.Error(), string(plain))
}
