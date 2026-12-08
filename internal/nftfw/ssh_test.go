package nftfw

import (
	"context"
	"os"
	"testing"
)

func TestParseSSListeningSSHPort(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want int
	}{
		{
			name: "ipv4 sshd listener",
			raw:  "LISTEN 0 128 0.0.0.0:22282 0.0.0.0:* users:((\"sshd\",pid=812,fd=3))\nLISTEN 0 128 [::]:22282 [::]:* users:((\"sshd\",pid=812,fd=4))\n",
			want: 22282,
		},
		{
			name: "tcp prefixed column layout",
			raw:  "tcp LISTEN 0 4096 *:29222 *:* users:((\"sshd\",pid=42,fd=3))\n",
			want: 29222,
		},
		{
			name: "ignores non sshd processes",
			raw:  "LISTEN 0 4096 0.0.0.0:443 0.0.0.0:* users:((\"xray\",pid=99,fd=7))\n",
			want: 0,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := ParseSSListeningSSHPort(tc.raw); got != tc.want {
				t.Fatalf("ParseSSListeningSSHPort() = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestParseSSHDConfigContent(t *testing.T) {
	mainCfg := `
# Global sshd config
Include /etc/ssh/sshd_config.d/*.conf
#Port 22
Port 2200
Match User backup
    Port 9999
`
	t.Run("include drop-in takes precedence", func(t *testing.T) {
		got := ParseSSHDConfigContent(mainCfg, func(_ string) []string {
			return []string{"# custom ssh port\nPort 22282\n"}
		})
		if got != 22282 {
			t.Fatalf("got %d, want 22282", got)
		}
	})

	t.Run("falls back to main Port when drop-in has no Port", func(t *testing.T) {
		got := ParseSSHDConfigContent(mainCfg, func(_ string) []string {
			return []string{"PasswordAuthentication no\n"}
		})
		if got != 2200 {
			t.Fatalf("got %d, want 2200", got)
		}
	})
}

func TestParseSystemdSocketListenPort(t *testing.T) {
	unitAndDropIn := `
[Socket]
ListenStream=22

[Socket]
ListenStream=
ListenStream=0.0.0.0:22282
ListenStream=[::]:22282
`
	if got := ParseSystemdSocketListenPort(unitAndDropIn); got != 22282 {
		t.Fatalf("ParseSystemdSocketListenPort() = %d, want 22282", got)
	}
}

func TestManagerStatusReportsDetectedSSHPort(t *testing.T) {
	mgr := NewManager(t.TempDir(), nil)
	mgr.SetHooksForTest(
		func(_ context.Context, name string, _ ...string) (string, error) {
			if name == "ss" {
				return "LISTEN 0 128 0.0.0.0:22282 0.0.0.0:* users:((\"sshd\",pid=101,fd=3))\n", nil
			}
			return "", nil
		},
		func(file string) (string, error) {
			if file == "ss" || file == "nft" {
				return "/usr/bin/" + file, nil
			}
			return "", os.ErrNotExist
		},
	)

	st := mgr.Status()
	if st.DetectedSSHPort != 22282 {
		t.Fatalf("Status().DetectedSSHPort = %d, want 22282", st.DetectedSSHPort)
	}
}
