package agentproto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ed25519"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"strings"
)

const (
	e2eTranscriptDomain = "xmb-master-e2e-v1"
	e2eFrameVersion     = byte(1)
	e2eDirClientToSrv   = byte(1)
	e2eDirSrvToClient   = byte(2)
	e2eNonceLen         = 32
	e2eFrameHeaderLen   = 1 + 8
	e2eAESKeyLen        = 32
	e2eGCMNonceLen      = 12
)

var (
	ErrMasterKeyVerifyFailed = errors.New("master Ed25519 signature verification failed")
	ErrE2EFrameInvalid       = errors.New("invalid encrypted frame")
	ErrE2ESequenceMismatch   = errors.New("encrypted frame sequence mismatch")
	ErrE2ESequenceExhausted  = errors.New("encrypted frame sequence exhausted")
)

type AuthInitPayload struct {
	ClientEphemeralPub string `json:"clientEphemeralPub"`
	ClientNonce        string `json:"clientNonce"`
}

type AuthRespPayload struct {
	ServerEphemeralPub string `json:"serverEphemeralPub"`
	ServerNonce        string `json:"serverNonce"`
	Signature          string `json:"signature"`
}

func GenerateMasterKeyPair() (ed25519.PublicKey, ed25519.PrivateKey, error) {
	return ed25519.GenerateKey(rand.Reader)
}

func EncodeMasterPublicKey(pub ed25519.PublicKey) string {
	if len(pub) != ed25519.PublicKeySize {
		return ""
	}
	return base64.StdEncoding.EncodeToString(pub)
}

func EncodeMasterPrivateKey(priv ed25519.PrivateKey) string {
	if len(priv) != ed25519.PrivateKeySize {
		return ""
	}
	return base64.StdEncoding.EncodeToString(priv.Seed())
}

func DecodeMasterPublicKey(raw string) (ed25519.PublicKey, error) {
	s := strings.TrimSpace(raw)
	for _, pfx := range []string{"ed25519:", "ed25519/", "ED25519:", "ED25519/"} {
		if after, ok := strings.CutPrefix(s, pfx); ok {
			s = strings.TrimSpace(after)
			break
		}
	}
	if s == "" {
		return nil, errors.New("empty master public key")
	}
	if len(s) == 64 {
		if b, err := hex.DecodeString(s); err == nil && len(b) == ed25519.PublicKeySize {
			return ed25519.PublicKey(b), nil
		}
	}
	cleaned := strings.ReplaceAll(s, ":", "")
	if len(cleaned) == 64 {
		if b, err := hex.DecodeString(cleaned); err == nil && len(b) == ed25519.PublicKeySize {
			return ed25519.PublicKey(b), nil
		}
	}
	for _, enc := range []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
		base64.URLEncoding,
		base64.RawURLEncoding,
	} {
		if b, err := enc.DecodeString(s); err == nil && len(b) == ed25519.PublicKeySize {
			return ed25519.PublicKey(b), nil
		}
	}
	return nil, fmt.Errorf("invalid Ed25519 master public key %q", raw)
}

func DecodeMasterPrivateKey(raw string) (ed25519.PrivateKey, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, errors.New("empty master private key")
	}
	for _, enc := range []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
	} {
		b, err := enc.DecodeString(s)
		if err != nil {
			continue
		}
		if len(b) == ed25519.SeedSize {
			return ed25519.NewKeyFromSeed(b), nil
		}
		if len(b) == ed25519.PrivateKeySize {
			return ed25519.PrivateKey(b), nil
		}
	}
	return nil, errors.New("invalid Ed25519 master private key")
}

func ComputeHandshakeDigest(clientPub, serverPub, clientNonce, serverNonce []byte, tokenHash string) [32]byte {
	h := sha256.New()
	_, _ = h.Write([]byte(e2eTranscriptDomain))
	_, _ = h.Write(clientPub)
	_, _ = h.Write(serverPub)
	_, _ = h.Write(clientNonce)
	_, _ = h.Write(serverNonce)
	_, _ = h.Write([]byte(strings.ToLower(strings.TrimSpace(tokenHash))))
	var out [32]byte
	h.Sum(out[:0])
	return out
}

type E2ECipher struct {
	sendAEAD cipher.AEAD
	recvAEAD cipher.AEAD
	sendIV   [e2eGCMNonceLen]byte
	recvIV   [e2eGCMNonceLen]byte
	sendDir  byte
	recvDir  byte
	sendSeq  uint64
	recvSeq  uint64
}

func DeriveSessionCipher(sharedSecret []byte, digest [32]byte, isServer bool) (*E2ECipher, error) {
	if len(sharedSecret) == 0 {
		return nil, errors.New("empty ECDH shared secret")
	}
	c2sKey, err := hkdf.Key(sha256.New, sharedSecret, digest[:], "xmb-e2e-v1-c2s-key", e2eAESKeyLen)
	if err != nil {
		return nil, err
	}
	s2cKey, err := hkdf.Key(sha256.New, sharedSecret, digest[:], "xmb-e2e-v1-s2c-key", e2eAESKeyLen)
	if err != nil {
		return nil, err
	}
	c2sIV, err := hkdf.Key(sha256.New, sharedSecret, digest[:], "xmb-e2e-v1-c2s-iv", e2eGCMNonceLen)
	if err != nil {
		return nil, err
	}
	s2cIV, err := hkdf.Key(sha256.New, sharedSecret, digest[:], "xmb-e2e-v1-s2c-iv", e2eGCMNonceLen)
	if err != nil {
		return nil, err
	}

	c2sBlock, err := aes.NewCipher(c2sKey)
	if err != nil {
		return nil, err
	}
	c2sGCM, err := cipher.NewGCM(c2sBlock)
	if err != nil {
		return nil, err
	}
	s2cBlock, err := aes.NewCipher(s2cKey)
	if err != nil {
		return nil, err
	}
	s2cGCM, err := cipher.NewGCM(s2cBlock)
	if err != nil {
		return nil, err
	}

	out := &E2ECipher{}
	if isServer {
		out.sendAEAD = s2cGCM
		out.recvAEAD = c2sGCM
		copy(out.sendIV[:], s2cIV)
		copy(out.recvIV[:], c2sIV)
		out.sendDir = e2eDirSrvToClient
		out.recvDir = e2eDirClientToSrv
	} else {
		out.sendAEAD = c2sGCM
		out.recvAEAD = s2cGCM
		copy(out.sendIV[:], c2sIV)
		copy(out.recvIV[:], s2cIV)
		out.sendDir = e2eDirClientToSrv
		out.recvDir = e2eDirSrvToClient
	}
	return out, nil
}

func buildFrameNonce(base [e2eGCMNonceLen]byte, seq uint64) [e2eGCMNonceLen]byte {
	var nonce [e2eGCMNonceLen]byte
	copy(nonce[:], base[:])
	var seqBuf [8]byte
	binary.BigEndian.PutUint64(seqBuf[:], seq)
	for i := range 8 {
		nonce[4+i] ^= seqBuf[i]
	}
	return nonce
}

func buildFrameAAD(seqBytes []byte, dir byte) [10]byte {
	var aad [10]byte
	aad[0] = e2eFrameVersion
	copy(aad[1:9], seqBytes[:8])
	aad[9] = dir
	return aad
}

func (c *E2ECipher) Seal(plaintext []byte) ([]byte, error) {
	if c.sendSeq == math.MaxUint64 {
		return nil, ErrE2ESequenceExhausted
	}
	seq := c.sendSeq
	c.sendSeq++

	header := make([]byte, e2eFrameHeaderLen, e2eFrameHeaderLen+len(plaintext)+c.sendAEAD.Overhead())
	header[0] = e2eFrameVersion
	binary.BigEndian.PutUint64(header[1:9], seq)

	nonce := buildFrameNonce(c.sendIV, seq)
	aad := buildFrameAAD(header[1:9], c.sendDir)
	return c.sendAEAD.Seal(header, nonce[:], plaintext, aad[:]), nil
}

func (c *E2ECipher) Open(frame []byte) ([]byte, error) {
	if len(frame) < e2eFrameHeaderLen+c.recvAEAD.Overhead() {
		return nil, ErrE2EFrameInvalid
	}
	if frame[0] != e2eFrameVersion {
		return nil, ErrE2EFrameInvalid
	}
	seq := binary.BigEndian.Uint64(frame[1:9])
	if seq != c.recvSeq {
		return nil, ErrE2ESequenceMismatch
	}
	nonce := buildFrameNonce(c.recvIV, seq)
	aad := buildFrameAAD(frame[1:9], c.recvDir)
	plain, err := c.recvAEAD.Open(nil, nonce[:], frame[e2eFrameHeaderLen:], aad[:])
	if err != nil {
		return nil, err
	}
	c.recvSeq++
	return plain, nil
}

type ClientHandshake struct {
	masterPub   ed25519.PublicKey
	tokenHash   string
	priv        *ecdh.PrivateKey
	clientPub   []byte
	clientNonce []byte
}

func NewClientHandshake(masterPub ed25519.PublicKey, tokenHash string) (*ClientHandshake, AuthInitPayload, error) {
	if len(masterPub) != ed25519.PublicKeySize {
		return nil, AuthInitPayload{}, errors.New("invalid Ed25519 master public key")
	}
	priv, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return nil, AuthInitPayload{}, err
	}
	nonce := make([]byte, e2eNonceLen)
	if _, err := rand.Read(nonce); err != nil {
		return nil, AuthInitPayload{}, err
	}
	clientPub := priv.PublicKey().Bytes()
	h := &ClientHandshake{
		masterPub:   masterPub,
		tokenHash:   strings.ToLower(strings.TrimSpace(tokenHash)),
		priv:        priv,
		clientPub:   clientPub,
		clientNonce: nonce,
	}
	payload := AuthInitPayload{
		ClientEphemeralPub: base64.StdEncoding.EncodeToString(clientPub),
		ClientNonce:        base64.StdEncoding.EncodeToString(nonce),
	}
	return h, payload, nil
}

func (h *ClientHandshake) Finish(resp AuthRespPayload) (*E2ECipher, error) {
	serverPubRaw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(resp.ServerEphemeralPub))
	if err != nil || len(serverPubRaw) != 32 {
		return nil, errors.New("invalid server ephemeral public key")
	}
	serverNonce, err := base64.StdEncoding.DecodeString(strings.TrimSpace(resp.ServerNonce))
	if err != nil || len(serverNonce) != e2eNonceLen {
		return nil, errors.New("invalid server handshake nonce")
	}
	sig, err := base64.StdEncoding.DecodeString(strings.TrimSpace(resp.Signature))
	if err != nil || len(sig) != ed25519.SignatureSize {
		return nil, ErrMasterKeyVerifyFailed
	}

	digest := ComputeHandshakeDigest(h.clientPub, serverPubRaw, h.clientNonce, serverNonce, h.tokenHash)
	if !ed25519.Verify(h.masterPub, digest[:], sig) {
		return nil, ErrMasterKeyVerifyFailed
	}

	serverPub, err := ecdh.X25519().NewPublicKey(serverPubRaw)
	if err != nil {
		return nil, fmt.Errorf("invalid server X25519 key: %w", err)
	}
	shared, err := h.priv.ECDH(serverPub)
	if err != nil {
		return nil, fmt.Errorf("X25519 key exchange failed: %w", err)
	}
	return DeriveSessionCipher(shared, digest, false)
}

func CompleteServerHandshake(masterPriv ed25519.PrivateKey, tokenHash string, init AuthInitPayload) (AuthRespPayload, *E2ECipher, error) {
	if len(masterPriv) != ed25519.PrivateKeySize {
		return AuthRespPayload{}, nil, errors.New("invalid Ed25519 master private key")
	}
	clientPubRaw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(init.ClientEphemeralPub))
	if err != nil || len(clientPubRaw) != 32 {
		return AuthRespPayload{}, nil, errors.New("invalid client ephemeral public key")
	}
	clientNonce, err := base64.StdEncoding.DecodeString(strings.TrimSpace(init.ClientNonce))
	if err != nil || len(clientNonce) != e2eNonceLen {
		return AuthRespPayload{}, nil, errors.New("invalid client handshake nonce")
	}
	clientPub, err := ecdh.X25519().NewPublicKey(clientPubRaw)
	if err != nil {
		return AuthRespPayload{}, nil, fmt.Errorf("invalid client X25519 key: %w", err)
	}

	serverPriv, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return AuthRespPayload{}, nil, err
	}
	serverNonce := make([]byte, e2eNonceLen)
	if _, err := rand.Read(serverNonce); err != nil {
		return AuthRespPayload{}, nil, err
	}
	serverPubRaw := serverPriv.PublicKey().Bytes()

	digest := ComputeHandshakeDigest(clientPubRaw, serverPubRaw, clientNonce, serverNonce, tokenHash)
	sig := ed25519.Sign(masterPriv, digest[:])

	shared, err := serverPriv.ECDH(clientPub)
	if err != nil {
		return AuthRespPayload{}, nil, fmt.Errorf("X25519 key exchange failed: %w", err)
	}
	ciph, err := DeriveSessionCipher(shared, digest, true)
	if err != nil {
		return AuthRespPayload{}, nil, err
	}

	resp := AuthRespPayload{
		ServerEphemeralPub: base64.StdEncoding.EncodeToString(serverPubRaw),
		ServerNonce:        base64.StdEncoding.EncodeToString(serverNonce),
		Signature:          base64.StdEncoding.EncodeToString(sig),
	}
	return resp, ciph, nil
}
