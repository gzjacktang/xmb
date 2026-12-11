package agentproto

import (
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
)

func DecodeCertPin(pin string) ([32]byte, error) {
	var zero [32]byte
	s := strings.TrimSpace(pin)
	for _, pfx := range []string{"sha256/", "sha256:", "SHA256/", "SHA256:"} {
		if after, ok := strings.CutPrefix(s, pfx); ok {
			s = strings.TrimSpace(after)
			break
		}
	}
	if s == "" {
		return zero, errors.New("empty certificate pin")
	}
	if len(s) == 64 {
		if raw, err := hex.DecodeString(s); err == nil && len(raw) == 32 {
			copy(zero[:], raw)
			return zero, nil
		}
	}
	cleaned := strings.ReplaceAll(s, ":", "")
	if len(cleaned) == 64 {
		if raw, err := hex.DecodeString(cleaned); err == nil && len(raw) == 32 {
			copy(zero[:], raw)
			return zero, nil
		}
	}
	for _, enc := range []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
		base64.URLEncoding,
		base64.RawURLEncoding,
	} {
		if raw, err := enc.DecodeString(s); err == nil && len(raw) == 32 {
			copy(zero[:], raw)
			return zero, nil
		}
	}
	return zero, fmt.Errorf("invalid SHA-256 certificate pin %q", pin)
}

func BuildMasterTLSConfig(pin string) (*tls.Config, error) {
	return BuildMasterTLSConfigWithOptions(pin, false, false)
}

func BuildMasterTLSConfigWithOptions(pin string, insecureSkipVerify bool, hasMasterKey bool) (*tls.Config, error) {
	trimmed := strings.TrimSpace(pin)
	if trimmed == "" {
		if insecureSkipVerify {
			if !hasMasterKey {
				return nil, errors.New("insecureSkipTlsVerify requires masterKey to be configured")
			}
			return &tls.Config{
				MinVersion:         tls.VersionTLS12,
				InsecureSkipVerify: true,
			}, nil
		}
		return &tls.Config{
			MinVersion: tls.VersionTLS12,
		}, nil
	}
	expected, err := DecodeCertPin(trimmed)
	if err != nil {
		return nil, err
	}
	return &tls.Config{
		MinVersion:         tls.VersionTLS12,
		InsecureSkipVerify: true,
		VerifyPeerCertificate: func(rawCerts [][]byte, _ [][]*x509.Certificate) error {
			if len(rawCerts) == 0 {
				return errors.New("master presented no TLS certificate")
			}
			if _, err := x509.ParseCertificate(rawCerts[0]); err != nil {
				return fmt.Errorf("invalid master TLS certificate: %w", err)
			}
			got := sha256.Sum256(rawCerts[0])
			if subtle.ConstantTimeCompare(got[:], expected[:]) != 1 {
				return errors.New("master TLS certificate SHA-256 pin mismatch")
			}
			return nil
		},
	}, nil
}
