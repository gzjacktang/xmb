package service

import (
	"encoding/base64"
	"strings"
	"testing"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

func TestSubServiceResolveMultiNodeAndUserinfo(t *testing.T) {
	db := initTrafficTestDB(t)
	inboundSvc := &InboundService{}
	subSvc := &SubService{}

	node := &model.Node{
		Name:           "hk-edge",
		Address:        "hk.example.com",
		Port:           443,
		Scheme:         "https",
		Enable:         true,
		Mode:           "agent",
		AgentTokenHash: "hash-hk",
	}
	if err := db.Create(node).Error; err != nil {
		t.Fatalf("create node: %v", err)
	}

	futureMs := time.Now().Add(7 * 24 * time.Hour).UnixMilli()
	clients := []model.Client{
		{
			Email:      "subuser@x",
			ID:         "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
			Password:   "trojan-pass-123",
			SubID:      "mysubtoken123456",
			Flow:       "xtls-rprx-vision",
			TotalGB:    10737418240,
			ExpiryTime: futureMs,
			Enable:     true,
		},
	}
	settingsJSON := clientsSettings(t, clients)

	localIb := &model.Inbound{
		UserId:         1,
		Tag:            "master-vless",
		Remark:         "Master-VLESS",
		Enable:         true,
		Port:           443,
		Protocol:       model.VLESS,
		SubSortIndex:   1,
		Settings:       `{"clients":` + extractClientsArrayJSON(t, settingsJSON) + `,"decryption":"none","encryption":"none"}`,
		StreamSettings: `{"network":"tcp","security":"reality","realitySettings":{"serverNames":["www.microsoft.com"],"shortIds":["abcd"],"settings":{"publicKey":"testPubKey123","fingerprint":"chrome","spiderX":"/"}}}`,
	}
	if err := db.Create(localIb).Error; err != nil {
		t.Fatalf("create local inbound: %v", err)
	}

	nid := node.Id
	agentIb := &model.Inbound{
		UserId:         1,
		NodeID:         &nid,
		Tag:            "n1-trojan",
		Remark:         "HK-Trojan",
		Enable:         true,
		Port:           8443,
		Protocol:       model.Trojan,
		SubSortIndex:   2,
		Settings:       settingsJSON,
		StreamSettings: `{"network":"ws","security":"tls","wsSettings":{"path":"/ws","host":"hk.example.com"},"tlsSettings":{"serverName":"hk.example.com","alpn":["h2","http/1.1"],"settings":{"fingerprint":"chrome"}}}`,
	}
	if err := db.Create(agentIb).Error; err != nil {
		t.Fatalf("create agent inbound: %v", err)
	}

	if err := inboundSvc.clientService.SyncInbound(nil, localIb.Id, clients); err != nil {
		t.Fatalf("sync local inbound: %v", err)
	}
	if err := inboundSvc.clientService.SyncInbound(nil, agentIb.Id, clients); err != nil {
		t.Fatalf("sync agent inbound: %v", err)
	}
	if err := db.Create(&xray.ClientTraffic{
		InboundId:  localIb.Id,
		Email:      "subuser@x",
		Enable:     true,
		Up:         1024,
		Down:       2048,
		Total:      10737418240,
		ExpiryTime: futureMs,
	}).Error; err != nil {
		t.Fatal(err)
	}

	res, err := subSvc.Resolve("mysubtoken123456", "master.example.com:2053")
	if err != nil {
		t.Fatalf("Resolve failed: %v", err)
	}
	if !strings.Contains(res.UserInfo, "upload=1024; download=2048; total=10737418240; expire=") {
		t.Fatalf("unexpected UserInfo header: %q", res.UserInfo)
	}

	decoded, err := base64.StdEncoding.DecodeString(res.Body)
	if err != nil {
		t.Fatalf("Base64 decode failed: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(string(decoded)), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected 2 subscription URIs, got %d: %q", len(lines), string(decoded))
	}
	if !strings.HasPrefix(lines[0], "vless://aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee@master.example.com:443?") || !strings.HasSuffix(lines[0], "#Master-VLESS") {
		t.Fatalf("unexpected local VLESS URI: %s", lines[0])
	}
	if !strings.Contains(lines[0], "flow=xtls-rprx-vision") || !strings.Contains(lines[0], "pbk=testPubKey123") {
		t.Fatalf("missing reality/flow params in VLESS URI: %s", lines[0])
	}
	if !strings.HasPrefix(lines[1], "trojan://trojan-pass-123@hk.example.com:8443?") || !strings.HasSuffix(lines[1], "#HK-Trojan") {
		t.Fatalf("unexpected agent Trojan URI: %s", lines[1])
	}

	if _, err := subSvc.Resolve("nonexistent-token", "master.example.com"); !IsSubNotFound(err) {
		t.Fatalf("expected IsSubNotFound for unknown token, got %v", err)
	}
}

func extractClientsArrayJSON(t *testing.T, settingsJSON string) string {
	t.Helper()
	idx := strings.Index(settingsJSON, "[")
	end := strings.LastIndex(settingsJSON, "]")
	if idx < 0 || end < idx {
		t.Fatalf("invalid settings JSON: %s", settingsJSON)
	}
	return settingsJSON[idx : end+1]
}
