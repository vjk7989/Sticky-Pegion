package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"sync"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

func ghEdgeQuietLogs(api interface {
	On(string, ...any) *mock.Call
}) {
	api.On("LogError", mock.Anything).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
}

func ghEdgeKeyPlugin(t *testing.T, key []byte) *Plugin {
	p, api := apiPlugin(t)
	api.On("KVGet", "gh_enckey").Return(key, nil)
	return p
}

// The AAD format is the contract: an independent AES-GCM with the documented
// AAD must open what ghSeal produced, and a sealed value made independently must open via ghOpen.
func TestGithubCryptoEdgeAADFormat(t *testing.T) {
	key := bytes.Repeat([]byte{3}, 32)
	p := ghEdgeKeyPlugin(t, key)
	block, err := aes.NewCipher(key)
	require.NoError(t, err)
	gcm, err := cipher.NewGCM(block)
	require.NoError(t, err)

	sealed, err := p.ghSeal("proj", "secret", []byte("whsec"))
	require.NoError(t, err)
	plain, err := gcm.Open(nil, sealed[:12], sealed[12:], []byte("wb-github:proj:secret"))
	require.NoError(t, err)
	assert.Equal(t, "whsec", string(plain))

	nonce := bytes.Repeat([]byte{1}, 12)
	mine := gcm.Seal(append([]byte(nil), nonce...), nonce, []byte("tok"), []byte("wb-github:proj:token"))
	got, err := p.ghOpen("proj", "token", mine)
	require.NoError(t, err)
	assert.Equal(t, "tok", string(got))
}

func TestGithubCryptoEdgeAADBinding(t *testing.T) {
	p := ghEdgeKeyPlugin(t, bytes.Repeat([]byte{7}, 32))
	sealed, err := p.ghSeal("ab12", "token", []byte("ghp_x"))
	require.NoError(t, err)
	for _, c := range []struct{ project, purpose string }{
		{"ab12", "secret"}, // purpose swap
		{"AB12", "token"},  // project case
		{"ab1", "token"},   // project prefix
		{"ab12 ", "token"}, // trailing space
		{"", "token"},      // empty project
		{"ab12", ""},       // empty purpose
		{"ab12", "Token"},  // purpose case
		{"ab12", "token\x00"},
	} {
		_, err := p.ghOpen(c.project, c.purpose, sealed)
		assert.EqualError(t, err, "github: decryption failed", "%q/%q", c.project, c.purpose)
	}
	got, err := p.ghOpen("ab12", "token", sealed)
	require.NoError(t, err)
	assert.Equal(t, "ghp_x", string(got))

	// A secret sealed for one purpose cannot be swapped into the other column.
	sec, err := p.ghSeal("ab12", "secret", []byte("whsec"))
	require.NoError(t, err)
	_, err = p.ghOpen("ab12", "token", sec)
	assert.EqualError(t, err, "github: decryption failed")
}

func TestGithubCryptoEdgeWrongKey(t *testing.T) {
	a := ghEdgeKeyPlugin(t, bytes.Repeat([]byte{1}, 32))
	b := ghEdgeKeyPlugin(t, bytes.Repeat([]byte{2}, 32))
	sealed, err := a.ghSeal("p", "token", []byte("ghp_x"))
	require.NoError(t, err)
	_, err = b.ghOpen("p", "token", sealed)
	assert.EqualError(t, err, "github: decryption failed")
}

func TestGithubCryptoEdgeLayoutAndNonces(t *testing.T) {
	p := ghEdgeKeyPlugin(t, bytes.Repeat([]byte{7}, 32))
	seen := map[string]bool{}
	for i := 0; i < 2000; i++ {
		s, err := p.ghSeal("p", "token", []byte("same"))
		require.NoError(t, err)
		require.Len(t, s, 12+4+16)
		n := string(s[:12])
		require.False(t, seen[n], "nonce repeated at %d", i)
		seen[n] = true
	}
	zero, err := p.ghSeal("p", "token", nil)
	require.NoError(t, err)
	assert.Len(t, zero, 28)
	assert.NotEqual(t, make([]byte, 12), zero[:12], "nonce is not all zero")
}

func TestGithubCryptoEdgeTruncatedBoundaries(t *testing.T) {
	p := ghEdgeKeyPlugin(t, bytes.Repeat([]byte{7}, 32))

	empty, err := p.ghSeal("p", "token", []byte{})
	require.NoError(t, err)
	require.Len(t, empty, 28)
	got, err := p.ghOpen("p", "token", empty)
	require.NoError(t, err, "nonce+16 (empty plaintext) is the shortest valid input")
	assert.Empty(t, got)

	_, err = p.ghOpen("p", "token", empty[:12])
	assert.EqualError(t, err, "github: decryption failed", "nonce only")
	_, err = p.ghOpen("p", "token", empty[:27])
	assert.EqualError(t, err, "github: decryption failed", "nonce+15")
	_, err = p.ghOpen("p", "token", []byte{})
	assert.EqualError(t, err, "github: decryption failed", "empty")

	full, err := p.ghSeal("p", "token", []byte("ghp_secret"))
	require.NoError(t, err)
	_, err = p.ghOpen("p", "token", full[:len(full)-1])
	assert.EqualError(t, err, "github: decryption failed", "one byte short")
	_, err = p.ghOpen("p", "token", append(append([]byte(nil), full...), 0))
	assert.EqualError(t, err, "github: decryption failed", "one byte extra")
	_, err = p.ghOpen("p", "token", full[1:])
	assert.EqualError(t, err, "github: decryption failed", "nonce shifted")
}

func TestGithubCryptoEdgeWrongLengthStoredKey(t *testing.T) {
	for _, n := range []int{1, 16, 24, 31, 33, 64} {
		p, api := apiPlugin(t)
		api.On("KVGet", "gh_enckey").Return(bytes.Repeat([]byte{5}, n), nil)
		ghEdgeQuietLogs(api)
		// No KVCompareAndSet expectation: overwriting a stored key would panic the mock.
		_, err := p.ghSeal("p", "token", []byte("x"))
		assert.EqualError(t, err, "github: key unavailable", "len %d", n)
		_, err = p.ghOpen("p", "token", make([]byte, 64))
		assert.EqualError(t, err, "github: key unavailable", "len %d", n)
		api.AssertNotCalled(t, "KVCompareAndSet", mock.Anything, mock.Anything, mock.Anything)
	}
}

func TestGithubCryptoEdgeCASFailures(t *testing.T) {
	t.Run("CAS error", func(t *testing.T) {
		p, api := apiPlugin(t)
		api.On("KVGet", "gh_enckey").Return(nil, nil).Once()
		api.On("KVCompareAndSet", "gh_enckey", []byte(nil), mock.Anything).Return(false, model.NewAppError("x", "y", nil, "dsn secret", 500)).Once()
		ghEdgeQuietLogs(api)
		_, err := p.ghKey()
		assert.EqualError(t, err, "github: key unavailable")
	})
	t.Run("lost CAS, re-read errors", func(t *testing.T) {
		p, api := apiPlugin(t)
		api.On("KVGet", "gh_enckey").Return(nil, nil).Once()
		api.On("KVCompareAndSet", "gh_enckey", []byte(nil), mock.Anything).Return(false, nil).Once()
		api.On("KVGet", "gh_enckey").Return(nil, model.NewAppError("x", "y", nil, "", 500)).Once()
		ghEdgeQuietLogs(api)
		_, err := p.ghKey()
		assert.EqualError(t, err, "github: key unavailable")
	})
	for _, n := range []int{0, 16, 33} {
		p, api := apiPlugin(t)
		api.On("KVGet", "gh_enckey").Return(nil, nil).Once()
		api.On("KVCompareAndSet", "gh_enckey", []byte(nil), mock.Anything).Return(false, nil).Once()
		api.On("KVGet", "gh_enckey").Return(bytes.Repeat([]byte{4}, n), nil).Once()
		ghEdgeQuietLogs(api)
		_, err := p.ghKey()
		assert.EqualError(t, err, "github: key unavailable", "lost CAS, stored len %d", n)
	}
}

func TestGithubCryptoEdgeKeyRandom(t *testing.T) {
	gen := func() []byte {
		p, api := apiPlugin(t)
		api.On("KVGet", "gh_enckey").Return(nil, nil).Once()
		api.On("KVCompareAndSet", "gh_enckey", []byte(nil), mock.Anything).Return(true, nil).Once()
		k, err := p.ghKey()
		require.NoError(t, err)
		require.Len(t, k, 32)
		return k
	}
	a, b := gen(), gen()
	assert.NotEqual(t, a, b)
	assert.NotEqual(t, make([]byte, 32), a)
}

// Many goroutines create the key at once against a KV with real CAS semantics:
// exactly one write wins and every caller ends up with the same key.
func TestGithubCryptoEdgeKVRace(t *testing.T) {
	p, api := apiPlugin(t)
	var mu sync.Mutex
	var stored []byte
	wins := 0
	api.On("KVGet", "gh_enckey").Return(func(string) ([]byte, *model.AppError) {
		mu.Lock()
		defer mu.Unlock()
		return append([]byte(nil), stored...), nil
	})
	api.On("KVCompareAndSet", "gh_enckey", mock.Anything, mock.Anything).Return(func(_ string, old, nv []byte) (bool, *model.AppError) {
		mu.Lock()
		defer mu.Unlock()
		if !bytes.Equal(old, stored) || (old == nil) != (stored == nil) {
			return false, nil
		}
		stored = append([]byte(nil), nv...)
		wins++
		return true, nil
	}).Maybe()

	const n = 32
	keys := make([][]byte, n)
	sealed := make([][]byte, n)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			k, err := p.ghKey()
			assert.NoError(t, err)
			keys[i] = k
			s, err := p.ghSeal("p", "token", []byte{byte(i)})
			assert.NoError(t, err)
			sealed[i] = s
		}(i)
	}
	close(start)
	wg.Wait()

	assert.Equal(t, 1, wins)
	for i := 0; i < n; i++ {
		assert.Equal(t, stored, keys[i], "goroutine %d", i)
		plain, err := p.ghOpen("p", "token", sealed[i])
		require.NoError(t, err, "goroutine %d", i)
		assert.Equal(t, []byte{byte(i)}, plain)
	}
}
