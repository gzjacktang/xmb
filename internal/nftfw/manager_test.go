package nftfw

import (
	"context"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestBuildRulesetAndValidation(t *testing.T) {
	t.Run("enabled_ruleset_with_three_groups", func(t *testing.T) {
		rs, hash, err := BuildRuleset(BuildOptions{
			Enabled:     true,
			IncludeSSH:  true,
			SSHPort:     2222,
			PanelPort:   2053,
			IncludeAuto: true,
			AutoRules: []RuleEntry{
				{Action: ActionAccept, Proto: ProtoBoth, PortFrom: 443, PortTo: 443},
			},
			IncludeCustom: true,
			CustomRules: []RuleEntry{
				{Action: ActionAccept, Proto: ProtoTCP, PortFrom: 8080, PortTo: 8090, Source: "203.0.113.0/24"},
				{Action: ActionDrop, Proto: ProtoUDP, PortFrom: 53, PortTo: 53, Source: "2001:db8::/32"},
			},
		})
		if err != nil {
			t.Fatalf("BuildRuleset unexpected error: %v", err)
		}
		if len(hash) != 64 {
			t.Fatalf("expected 64-char sha256 hash, got %q", hash)
		}
		for _, expected := range []string{
			"table inet xmb {}",
			"delete table inet xmb",
			"type filter hook input priority 0; policy drop;",
			"tcp dport 2222 accept",
			"tcp dport 2053 accept",
			"tcp dport 443 accept",
			"udp dport 443 accept",
			"ip saddr 203.0.113.0/24 tcp dport 8080-8090 accept",
			"ip6 saddr 2001:db8::/32 udp dport 53 drop",
		} {
			if !strings.Contains(rs, expected) {
				t.Errorf("ruleset missing %q:\n%s", expected, rs)
			}
		}
	})

	t.Run("disabled_emits_flush_only", func(t *testing.T) {
		rs, _, err := BuildRuleset(BuildOptions{Enabled: false, IncludeSSH: true, SSHPort: 22})
		if err != nil {
			t.Fatalf("BuildRuleset disabled error: %v", err)
		}
		if strings.Contains(rs, "policy drop") {
			t.Fatalf("disabled ruleset should not contain policy drop:\n%s", rs)
		}
	})

	t.Run("rejects_bad_cidr_or_port", func(t *testing.T) {
		_, _, err := BuildRuleset(BuildOptions{
			Enabled:       true,
			IncludeCustom: true,
			CustomRules: []RuleEntry{
				{Action: ActionAccept, Proto: ProtoTCP, PortFrom: 443, Source: "not-a-cidr; accept"},
			},
		})
		if err == nil {
			t.Fatalf("expected invalid CIDR to be rejected")
		}
	})

	t.Run("udp_hop_emits_prerouting_redirect_chain", func(t *testing.T) {
		rs, _, err := BuildRuleset(BuildOptions{
			Enabled:     true,
			IncludeSSH:  true,
			SSHPort:     22282,
			IncludeAuto: true,
			AutoRules: []RuleEntry{
				{Action: ActionAccept, Proto: ProtoUDP, PortFrom: 8443, PortTo: 8443},
				{Action: ActionAccept, Proto: ProtoUDP, PortFrom: 20000, PortTo: 50000, RedirectToPort: 8443},
			},
		})
		if err != nil {
			t.Fatalf("BuildRuleset unexpected error: %v", err)
		}
		for _, expected := range []string{
			"tcp dport 22282 accept",
			"udp dport 8443 accept",
			"udp dport 20000-50000 accept",
			"chain prerouting {",
			"type nat hook prerouting priority dstnat; policy accept;",
			"udp dport 20000-50000 redirect to :8443",
		} {
			if !strings.Contains(rs, expected) {
				t.Errorf("ruleset missing %q:\n%s", expected, rs)
			}
		}
	})

	t.Run("rejects_invalid_redirect_to_port", func(t *testing.T) {
		_, _, err := BuildRuleset(BuildOptions{
			Enabled:     true,
			IncludeAuto: true,
			AutoRules: []RuleEntry{
				{Action: ActionAccept, Proto: ProtoTCP, PortFrom: 20000, PortTo: 30000, RedirectToPort: 8443},
			},
		})
		if err == nil || !strings.Contains(err.Error(), "redirectToPort") {
			t.Fatalf("expected non-UDP redirectToPort to be rejected, got %v", err)
		}
	})
}

func TestParseUFWNumberedStatus(t *testing.T) {
	sample := `Status: active

     To                         Action      From
     --                         ------      ----
[ 1] OpenSSH                    ALLOW IN    Anywhere
[ 2] 8443/tcp                   ALLOW IN    203.0.113.0/24
[ 3] 10000:10010/udp            ALLOW IN    Anywhere
[ 4] OpenSSH (v6)               ALLOW IN    Anywhere (v6)
`
	active, rules := ParseUFWNumberedStatus(sample)
	if !active {
		t.Fatalf("expected active=true")
	}
	if len(rules) != 3 {
		t.Fatalf("expected 3 deduplicated rules, got %d: %+v", len(rules), rules)
	}
	if rules[0].PortFrom != 22 || rules[0].Proto != ProtoTCP {
		t.Fatalf("unexpected rule[0]: %+v", rules[0])
	}
	if rules[1].PortFrom != 8443 || rules[1].Source != "203.0.113.0/24" {
		t.Fatalf("unexpected rule[1]: %+v", rules[1])
	}
	if rules[2].PortFrom != 10000 || rules[2].PortTo != 10010 || rules[2].Proto != ProtoUDP {
		t.Fatalf("unexpected rule[2]: %+v", rules[2])
	}
}

func TestManagerApplyConfirmAndAutoRollback(t *testing.T) {
	dir := t.TempDir()
	var mu sync.Mutex
	var appliedFiles []string
	var lastConfirmedEnabled bool
	var lastConfirmedHash string

	mgr := NewManager(dir, func(enabled bool, hash string) {
		mu.Lock()
		lastConfirmedEnabled = enabled
		lastConfirmedHash = hash
		mu.Unlock()
	})
	defer mgr.Stop()

	mgr.SetHooksForTest(
		func(_ context.Context, name string, args ...string) (string, error) {
			if name == "nft" && len(args) == 2 && args[0] == "-f" {
				raw, _ := os.ReadFile(args[1])
				mu.Lock()
				appliedFiles = append(appliedFiles, string(raw))
				mu.Unlock()
			}
			return "", nil
		},
		func(file string) (string, error) {
			if file == "nft" {
				return "/usr/sbin/nft", nil
			}
			return "", os.ErrNotExist
		},
	)

	rs1, h1, err := BuildRuleset(BuildOptions{Enabled: true, IncludeSSH: true, SSHPort: 22})
	if err != nil {
		t.Fatalf("build rs1: %v", err)
	}
	appRes, err := mgr.Apply(ApplyRequest{Ruleset: rs1, Hash: h1, Enabled: true, RollbackSecs: 10}, false)
	if err != nil {
		t.Fatalf("Apply rs1: %v", err)
	}
	if !appRes.OK || appRes.RollbackDeadline <= 0 {
		t.Fatalf("expected active rollback deadline, got %+v", appRes)
	}

	if _, err := mgr.Confirm(h1); err != nil {
		t.Fatalf("Confirm rs1: %v", err)
	}
	mu.Lock()
	if !lastConfirmedEnabled || lastConfirmedHash != h1 {
		t.Fatalf("expected confirmed state (%v, %s), got (%v, %s)", true, h1, lastConfirmedEnabled, lastConfirmedHash)
	}
	mu.Unlock()

	rsLockout, hLockout, err := BuildRuleset(BuildOptions{Enabled: true, IncludeSSH: false})
	if err != nil {
		t.Fatalf("build lockout rs: %v", err)
	}
	if _, err := mgr.Apply(ApplyRequest{Ruleset: rsLockout, Hash: hLockout, Enabled: true, RollbackSecs: 30}, true); err != nil {
		t.Fatalf("Apply lockout: %v", err)
	}

	rbRes, err := mgr.RollbackNow()
	if err != nil {
		t.Fatalf("RollbackNow: %v", err)
	}
	if rbRes.RestoredHash != h1 {
		t.Fatalf("expected rollback to restore h1 (%s), got %s", h1, rbRes.RestoredHash)
	}
	st := mgr.Status()
	if st.Pending || st.Hash != h1 {
		t.Fatalf("expected non-pending status with hash %s, got %+v", h1, st)
	}

	mgr.mu.Lock()
	mgr.pending = true
	mgr.pendingHash = hLockout
	mgr.previousEnabled = true
	mgr.generation++
	gen := mgr.generation
	_ = writeAtomicFile(mgr.confPath, []byte(rsLockout), 0o600)
	mgr.mu.Unlock()

	mgr.rollbackOnTimeout(gen)
	time.Sleep(10 * time.Millisecond)

	stAfter := mgr.Status()
	if stAfter.Pending || stAfter.Hash != h1 {
		t.Fatalf("expected timeout rollback to restore h1 (%s), got %+v", h1, stAfter)
	}
}
