package agentproto

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"strings"
	"testing"
)

func TestMasterKeyEncodeDecodeFormats(t *testing.T) {
	pub, priv, err := GenerateMasterKeyPair()
	if err != nil {
		t.Fatalf("GenerateMasterKeyPair: %v", err)
	}
	encodedPriv := EncodeMasterPrivateKey(priv)
	decodedPriv, err := DecodeMasterPrivateKey(encodedPriv)
	if err != nil {
		t.Fatalf("DecodeMasterPrivateKey: %v", err)
	}
	if !bytes.Equal(decodedPriv, priv) {
		t.Fatal("decoded private key does not match generated key")
	}

	cases := []struct {
		name  string
		input string
		valid bool
	}{
		{"std-base64", EncodeMasterPublicKey(pub), true},
		{"raw-base64", base64.RawStdEncoding.EncodeToString(pub), true},
		{"prefix-colon", "ed25519:" + EncodeMasterPublicKey(pub), true},
		{"prefix-slash", "ED25519/" + base64.RawURLEncoding.EncodeToString(pub), true},
		{"hex-lower", hex.EncodeToString(pub), true},
		{"hex-upper", strings.ToUpper(hex.EncodeToString(pub)), true},
		{"empty", "   ", false},
		{"short", "abcd", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := DecodeMasterPublicKey(tc.input)
			if tc.valid {
				if err != nil {
					t.Fatalf("DecodeMasterPublicKey(%q) failed: %v", tc.input, err)
				}
				if !bytes.Equal(got, pub) {
					t.Fatalf("DecodeMasterPublicKey(%q) mismatch", tc.input)
				}
			} else if err == nil {
				t.Fatalf("DecodeMasterPublicKey(%q) succeeded unexpectedly", tc.input)
			}
		})
	}
}

func TestE2EHandshakeAndFrameCipher(t *testing.T) {
	pub, priv, err := GenerateMasterKeyPair()
	if err != nil {
		t.Fatalf("GenerateMasterKeyPair: %v", err)
	}
	otherPub, _, err := GenerateMasterKeyPair()
	if err != nil {
		t.Fatalf("GenerateMasterKeyPair(other): %v", err)
	}
	tokenHash := HashToken("xmbt_e2e_test_token")

	t.Run("bidirectional roundtrip and replay rejection", func(t *testing.T) {
		clientHS, initMsg, err := NewClientHandshake(pub, tokenHash)
		if err != nil {
			t.Fatalf("NewClientHandshake: %v", err)
		}
		respMsg, serverCipher, err := CompleteServerHandshake(priv, tokenHash, initMsg)
		if err != nil {
			t.Fatalf("CompleteServerHandshake: %v", err)
		}
		clientCipher, err := clientHS.Finish(respMsg)
		if err != nil {
			t.Fatalf("ClientHandshake.Finish: %v", err)
		}

		c2sPlain := []byte(`{"v":2,"kind":"hello","payload":{"agentVersion":"2.0.9"}}`)
		sealedC2S, err := clientCipher.Seal(c2sPlain)
		if err != nil {
			t.Fatalf("client Seal: %v", err)
		}
		if bytes.Contains(sealedC2S, []byte("2.0.9")) {
			t.Fatal("ciphertext must not contain plaintext")
		}
		openedC2S, err := serverCipher.Open(sealedC2S)
		if err != nil {
			t.Fatalf("server Open: %v", err)
		}
		if !bytes.Equal(openedC2S, c2sPlain) {
			t.Fatalf("opened = %q, want %q", openedC2S, c2sPlain)
		}

		if _, err := serverCipher.Open(sealedC2S); !errors.Is(err, ErrE2ESequenceMismatch) {
			t.Fatalf("replayed frame err = %v, want ErrE2ESequenceMismatch", err)
		}

		s2cPlain := []byte(`{"v":2,"kind":"req","id":"1","method":"sync_config"}`)
		sealedS2C, err := serverCipher.Seal(s2cPlain)
		if err != nil {
			t.Fatalf("server Seal: %v", err)
		}
		openedS2C, err := clientCipher.Open(sealedS2C)
		if err != nil {
			t.Fatalf("client Open: %v", err)
		}
		if !bytes.Equal(openedS2C, s2cPlain) {
			t.Fatalf("opened s2c = %q, want %q", openedS2C, s2cPlain)
		}

		tampered, err := clientCipher.Seal([]byte("secret-payload"))
		if err != nil {
			t.Fatalf("client Seal(2): %v", err)
		}
		tampered[len(tampered)-1] ^= 0x01
		if _, err := serverCipher.Open(tampered); err == nil {
			t.Fatal("expected tampered frame to fail authentication")
		}
	})

	t.Run("rejects wrong master public key", func(t *testing.T) {
		clientHS, initMsg, err := NewClientHandshake(otherPub, tokenHash)
		if err != nil {
			t.Fatalf("NewClientHandshake: %v", err)
		}
		respMsg, _, err := CompleteServerHandshake(priv, tokenHash, initMsg)
		if err != nil {
			t.Fatalf("CompleteServerHandshake: %v", err)
		}
		if _, err := clientHS.Finish(respMsg); !errors.Is(err, ErrMasterKeyVerifyFailed) {
			t.Fatalf("Finish err = %v, want ErrMasterKeyVerifyFailed", err)
		}
	})

	t.Run("rejects mismatched token hash", func(t *testing.T) {
		clientHS, initMsg, err := NewClientHandshake(pub, tokenHash)
		if err != nil {
			t.Fatalf("NewClientHandshake: %v", err)
		}
		respMsg, _, err := CompleteServerHandshake(priv, HashToken("xmbt_other_token"), initMsg)
		if err != nil {
			t.Fatalf("CompleteServerHandshake: %v", err)
		}
		if _, err := clientHS.Finish(respMsg); !errors.Is(err, ErrMasterKeyVerifyFailed) {
			t.Fatalf("Finish err = %v, want ErrMasterKeyVerifyFailed", err)
		}
	})
}

func TestBuildMasterTLSConfigWithOptions(t *testing.T) {
	if _, err := BuildMasterTLSConfigWithOptions("", true, false); err == nil {
		t.Fatal("expected insecureSkipTlsVerify without masterKey to fail")
	}
	cfg, err := BuildMasterTLSConfigWithOptions("", true, true)
	if err != nil {
		t.Fatalf("BuildMasterTLSConfigWithOptions(insecure, with masterKey): %v", err)
	}
	if !cfg.InsecureSkipVerify {
		t.Fatal("expected InsecureSkipVerify=true")
	}
}
