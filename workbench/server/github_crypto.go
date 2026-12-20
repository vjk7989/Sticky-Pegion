package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
)

const ghKeyKV = "gh_enckey"

func ghAAD(projectID, purpose string) []byte {
	return []byte("wb-github:" + projectID + ":" + purpose)
}

// ghKey returns the 32-byte encryption key, creating it on first use.
func (p *Plugin) ghKey() ([]byte, error) {
	errUnavailable := errors.New("github: key unavailable")
	key, appErr := p.API.KVGet(ghKeyKV)
	if appErr != nil {
		p.API.LogError("github: key read failed", "err", appErr.Error())
		return nil, errUnavailable
	}
	if len(key) == 32 {
		return key, nil
	}
	if len(key) != 0 {
		p.API.LogError("github: stored key has wrong length")
		return nil, errUnavailable
	}
	key = make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		p.API.LogError("github: key generation failed", "err", err.Error())
		return nil, errUnavailable
	}
	ok, appErr := p.API.KVCompareAndSet(ghKeyKV, nil, key)
	if appErr != nil {
		p.API.LogError("github: key store failed", "err", appErr.Error())
		return nil, errUnavailable
	}
	if ok {
		return key, nil
	}
	stored, appErr := p.API.KVGet(ghKeyKV)
	if appErr != nil {
		p.API.LogError("github: key read failed", "err", appErr.Error())
		return nil, errUnavailable
	}
	if len(stored) != 32 {
		p.API.LogError("github: stored key has wrong length")
		return nil, errUnavailable
	}
	return stored, nil
}

func ghGCM(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// ghSeal encrypts plain, binding it to the project and purpose. Output is nonce||ciphertext.
func (p *Plugin) ghSeal(projectID, purpose string, plain []byte) ([]byte, error) {
	errSeal := errors.New("github: encryption failed")
	key, err := p.ghKey()
	if err != nil {
		return nil, err
	}
	gcm, err := ghGCM(key)
	if err != nil {
		return nil, errSeal
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, errSeal
	}
	return gcm.Seal(nonce, nonce, plain, ghAAD(projectID, purpose)), nil
}

// ghOpen reverses ghSeal.
func (p *Plugin) ghOpen(projectID, purpose string, sealed []byte) ([]byte, error) {
	errOpen := errors.New("github: decryption failed")
	key, err := p.ghKey()
	if err != nil {
		return nil, err
	}
	gcm, err := ghGCM(key)
	if err != nil {
		return nil, errOpen
	}
	n := gcm.NonceSize()
	if len(sealed) < n+gcm.Overhead() {
		return nil, errOpen
	}
	plain, err := gcm.Open(nil, sealed[:n], sealed[n:], ghAAD(projectID, purpose))
	if err != nil {
		return nil, errOpen
	}
	return plain, nil
}
