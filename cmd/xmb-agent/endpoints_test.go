package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/agentproto"
)

func TestLoadAgentConfigFallbacks(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "agent.json")
	raw := `{
		"masterUrl": "wss://primary.example.com/xmb-agent/ws",
		"nodeToken": "xmbt_test_token",
		"certSha256": "",
		"fallbacks": [
			{"masterUrl": "wss://backup.example.com:20223/xmb-agent/ws", "certSha256": ""}
		]
	}`
	if err := os.WriteFile(cfgPath, []byte(raw), 0o600); err != nil {
		t.Fatalf("write agent.json: %v", err)
	}
	cfg, err := loadAgentConfig(cfgPath)
	if err != nil {
		t.Fatalf("loadAgentConfig: %v", err)
	}
	if len(cfg.Fallbacks) != 1 || cfg.Fallbacks[0].MasterURL != "wss://backup.example.com:20223/xmb-agent/ws" {
		t.Fatalf("unexpected fallbacks: %+v", cfg.Fallbacks)
	}
}

func TestUpdateMasterEndpointsProbesBeforePersisting(t *testing.T) {
	probeHits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer xmbt_secret" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Header.Get("X-XMB-Agent-Probe") == "1" {
			probeHits++
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.WriteHeader(http.StatusBadRequest)
	}))
	defer srv.Close()

	badSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	}))
	defer badSrv.Close()

	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "agent.json")
	initialCfg := &AgentConfig{
		MasterURL: "ws://old.example.com:2053/xmb-agent/ws",
		NodeToken: "xmbt_secret",
	}
	if err := atomicWriteJSON(cfgPath, initialCfg, 0o600); err != nil {
		t.Fatalf("atomicWriteJSON: %v", err)
	}
	client := NewAgentClient(initialCfg, cfgPath, nil, nil)

	t.Run("failed probe preserves existing agent.json", func(t *testing.T) {
		badWS := "ws" + strings.TrimPrefix(badSrv.URL, "http") + "/xmb-agent/ws"
		_, err := client.updateMasterEndpoints(agentproto.UpdateMasterEndpointsRequest{
			MasterURL: badWS,
		})
		if err == nil {
			t.Fatalf("expected error on 403 probe")
		}
		raw, rErr := os.ReadFile(cfgPath)
		if rErr != nil {
			t.Fatalf("ReadFile: %v", rErr)
		}
		var persisted AgentConfig
		if uErr := json.Unmarshal(raw, &persisted); uErr != nil {
			t.Fatalf("Unmarshal: %v", uErr)
		}
		if persisted.MasterURL != "ws://old.example.com:2053/xmb-agent/ws" {
			t.Fatalf("agent.json was overwritten on failed probe: %+v", persisted)
		}
	})

	t.Run("successful probe persists primary and fallbacks", func(t *testing.T) {
		goodWS := "ws" + strings.TrimPrefix(srv.URL, "http") + "/xmb-agent/ws"
		res, err := client.updateMasterEndpoints(agentproto.UpdateMasterEndpointsRequest{
			MasterURL:  goodWS,
			CertSha256: "",
			Fallbacks: []agentproto.MasterEndpoint{
				{MasterURL: "ws://backup.example.com:2053/xmb-agent/ws"},
			},
		})
		if err != nil {
			t.Fatalf("updateMasterEndpoints: %v", err)
		}
		if res.ActiveMasterURL != goodWS || !res.Reconnecting {
			t.Fatalf("unexpected result: %+v", res)
		}
		if probeHits != 1 {
			t.Fatalf("probeHits = %d, want 1", probeHits)
		}
		raw, rErr := os.ReadFile(cfgPath)
		if rErr != nil {
			t.Fatalf("ReadFile: %v", rErr)
		}
		var persisted AgentConfig
		if uErr := json.Unmarshal(raw, &persisted); uErr != nil {
			t.Fatalf("Unmarshal: %v", uErr)
		}
		if persisted.MasterURL != goodWS || len(persisted.Fallbacks) != 1 {
			t.Fatalf("unexpected persisted config: %+v", persisted)
		}
		eps := client.snapshotEndpoints()
		if len(eps) != 2 || eps[0].MasterURL != goodWS {
			t.Fatalf("unexpected in-memory endpoints: %+v", eps)
		}
	})

	t.Run("probeMasterEndpoint honors context and auth", func(t *testing.T) {
		goodWS := "ws" + strings.TrimPrefix(srv.URL, "http") + "/xmb-agent/ws"
		if err := client.probeMasterEndpoint(context.Background(), agentproto.MasterEndpoint{MasterURL: goodWS}); err != nil {
			t.Fatalf("probeMasterEndpoint: %v", err)
		}
	})
}
