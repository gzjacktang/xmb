package agentproto

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"strings"
	"testing"
)

func TestGenerateAndMatchToken(t *testing.T) {
	plain, prefix, hash, err := GenerateToken()
	if err != nil {
		t.Fatalf("GenerateToken failed: %v", err)
	}
	if !strings.HasPrefix(plain, "xmbt_") || len(plain) != 53 {
		t.Fatalf("unexpected plain token format: %q", plain)
	}
	if prefix != plain[:12] {
		t.Fatalf("prefix = %q, want %q", prefix, plain[:12])
	}
	if !MatchTokenHash(plain, hash) {
		t.Fatal("MatchTokenHash rejected generated token")
	}
	if MatchTokenHash(plain+"x", hash) {
		t.Fatal("MatchTokenHash accepted modified token")
	}
	if MatchTokenHash("", hash) {
		t.Fatal("MatchTokenHash accepted empty token")
	}
}

func TestDecodeCertPinFormats(t *testing.T) {
	rawCert := []byte("xmb-test-certificate-payload")
	want := sha256.Sum256(rawCert)

	cases := []struct {
		name  string
		input string
		valid bool
	}{
		{"std-base64", base64.StdEncoding.EncodeToString(want[:]), true},
		{"raw-base64", base64.RawStdEncoding.EncodeToString(want[:]), true},
		{"sha256-prefix", "sha256/" + base64.StdEncoding.EncodeToString(want[:]), true},
		{"hex-lower", hex.EncodeToString(want[:]), true},
		{"hex-upper", strings.ToUpper(hex.EncodeToString(want[:])), true},
		{"empty", "   ", false},
		{"short", "abcd", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := DecodeCertPin(tc.input)
			if tc.valid {
				if err != nil {
					t.Fatalf("DecodeCertPin(%q) failed: %v", tc.input, err)
				}
				if got != want {
					t.Fatalf("DecodeCertPin(%q) = %x, want %x", tc.input, got, want)
				}
			} else if err == nil {
				t.Fatalf("DecodeCertPin(%q) succeeded unexpectedly", tc.input)
			}
		})
	}
}

func FuzzDecodeCertPin(f *testing.F) {
	seed := sha256.Sum256([]byte("seed"))
	f.Add(hex.EncodeToString(seed[:]))
	f.Add(base64.StdEncoding.EncodeToString(seed[:]))
	f.Add("sha256/" + base64.StdEncoding.EncodeToString(seed[:]))
	f.Add("")
	f.Add("not-a-pin")
	f.Fuzz(func(t *testing.T, s string) {
		got, err := DecodeCertPin(s)
		if err != nil && got != ([32]byte{}) {
			t.Fatalf("DecodeCertPin(%q): error %v but returned non-zero bytes %x", s, err, got)
		}
	})
}
