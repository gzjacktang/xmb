package service

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/agentproto"
	"github.com/mhsanaei/3x-ui/v3/internal/database"
)

func writeTestSelfSignedCert(t *testing.T) (string, string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "panel.example.com"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(24 * time.Hour),
		DNSNames:     []string{"panel.example.com"},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatalf("CreateCertificate: %v", err)
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		t.Fatalf("MarshalECPrivateKey: %v", err)
	}
	dir := t.TempDir()
	certPath := filepath.Join(dir, "cert.pem")
	keyPath := filepath.Join(dir, "key.pem")
	if err := os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o600); err != nil {
		t.Fatalf("write cert: %v", err)
	}
	if err := os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}), 0o600); err != nil {
		t.Fatalf("write key: %v", err)
	}
	return certPath, keyPath
}

func TestSettingCDNValidation(t *testing.T) {
	if err := database.InitDB(filepath.Join(t.TempDir(), "x-ui.db")); err != nil {
		t.Fatalf("InitDB: %v", err)
	}
	t.Cleanup(func() { _ = database.CloseDB() })

	settingSvc := &SettingService{}

	t.Run("cdn mode requires publicBaseURL", func(t *testing.T) {
		all, err := settingSvc.GetAllSetting()
		if err != nil {
			t.Fatalf("GetAllSetting: %v", err)
		}
		all.AgentConnectMode = "cdn"
		all.PublicBaseURL = ""
		if err := all.CheckValid(); err == nil || !strings.Contains(err.Error(), "publicBaseURL") {
			t.Fatalf("expected publicBaseURL error, got %v", err)
		}
	})

	t.Run("publicBaseURL rejects path", func(t *testing.T) {
		all, err := settingSvc.GetAllSetting()
		if err != nil {
			t.Fatalf("GetAllSetting: %v", err)
		}
		all.PublicBaseURL = "https://xmb.example.com/panel"
		if err := all.CheckValid(); err == nil || !strings.Contains(err.Error(), "面板对外地址") {
			t.Fatalf("expected path validation error, got %v", err)
		}
	})

	t.Run("valid cdn settings and agentDirectHost normalize cleanly", func(t *testing.T) {
		all, err := settingSvc.GetAllSetting()
		if err != nil {
			t.Fatalf("GetAllSetting: %v", err)
		}
		all.PublicBaseURL = "https://xmb.example.com/"
		all.AgentConnectMode = "cdn"
		all.AgentDirectHost = "agent.example.com"
		all.TrustCloudflare = true
		if err := all.CheckValid(); err != nil {
			t.Fatalf("CheckValid unexpected err: %v", err)
		}
		if all.PublicBaseURL != "https://xmb.example.com" {
			t.Fatalf("PublicBaseURL = %q, want trimmed", all.PublicBaseURL)
		}
		if err := settingSvc.UpdateAllSetting(all); err != nil {
			t.Fatalf("UpdateAllSetting: %v", err)
		}
		rawDefaults, err := settingSvc.GetDefaultSettings("xmb.example.com")
		if err != nil {
			t.Fatalf("GetDefaultSettings: %v", err)
		}
		defMap := rawDefaults.(map[string]any)
		if defMap["publicBaseURL"] != "https://xmb.example.com" || defMap["agentConnectMode"] != "cdn" || defMap["trustCloudflare"] != true {
			t.Fatalf("unexpected defaults: %+v", defMap)
		}
	})
}

type testAgentEndpointCfg struct {
	webDomain   string
	webPort     int
	webBasePath string
	publicBase  string
	connectMode string
	directHost  string
}

func TestResolveAgentEndpointsAndInstallCommand(t *testing.T) {
	if err := database.InitDB(filepath.Join(t.TempDir(), "x-ui.db")); err != nil {
		t.Fatalf("InitDB: %v", err)
	}
	t.Cleanup(func() { _ = database.CloseDB() })

	certPath, keyPath := writeTestSelfSignedCert(t)
	settingSvc := &SettingService{}
	nodeSvc := &NodeService{}

	configure := func(t *testing.T, fn func(cfg *testAgentEndpointCfg)) {
		t.Helper()
		all, err := settingSvc.GetAllSetting()
		if err != nil {
			t.Fatalf("GetAllSetting: %v", err)
		}
		cfg := testAgentEndpointCfg{
			webDomain:   "xmb.example.com",
			webPort:     20223,
			webBasePath: "/p/",
			connectMode: "direct",
		}
		fn(&cfg)
		all.WebCertFile = certPath
		all.WebKeyFile = keyPath
		all.WebDomain = cfg.webDomain
		all.WebPort = cfg.webPort
		all.WebBasePath = cfg.webBasePath
		all.PublicBaseURL = cfg.publicBase
		all.AgentConnectMode = cfg.connectMode
		all.AgentDirectHost = cfg.directHost
		if err := settingSvc.UpdateAllSetting(all); err != nil {
			t.Fatalf("UpdateAllSetting: %v", err)
		}
	}

	t.Run("direct mode with agentDirectHost and publicBaseURL generates masterKey, insecure-tls and CDN fallback", func(t *testing.T) {
		configure(t, func(c *testAgentEndpointCfg) {
			c.publicBase = "https://xmb.example.com"
			c.directHost = "agent.example.com"
			c.connectMode = "direct"
		})
		prov, err := nodeSvc.CreateAgentNode(NodeFormInput{Name: "n-direct-dual"}, "xmb.example.com", true)
		if err != nil {
			t.Fatalf("CreateAgentNode: %v", err)
		}
		if prov.ConnectMode != "direct" || prov.UsePin || prov.CertSha256 != "" || prov.MasterPublicKey == "" || !prov.InsecureSkipTLSVerify {
			t.Fatalf("unexpected provision mode/key: %+v", prov)
		}
		if _, err := agentproto.DecodeMasterPublicKey(prov.MasterPublicKey); err != nil {
			t.Fatalf("invalid MasterPublicKey %q: %v", prov.MasterPublicKey, err)
		}
		if prov.MasterWsUrl != "wss://agent.example.com:20223/p/xmb-agent/ws" {
			t.Fatalf("MasterWsUrl = %q", prov.MasterWsUrl)
		}
		if len(prov.Fallbacks) != 1 || prov.Fallbacks[0].MasterURL != "wss://xmb.example.com/p/xmb-agent/ws" || prov.Fallbacks[0].CertSha256 != "" || prov.Fallbacks[0].InsecureSkipTLSVerify {
			t.Fatalf("Fallbacks = %+v", prov.Fallbacks)
		}
		if !strings.Contains(prov.InstallCommand, "--master-key '") ||
			!strings.Contains(prov.InstallCommand, "--no-pin") ||
			!strings.Contains(prov.InstallCommand, "--insecure-tls") ||
			!strings.Contains(prov.InstallCommand, "--fallback-master 'wss://xmb.example.com/p/xmb-agent/ws' --fallback-no-pin") {
			t.Fatalf("InstallCommand = %s", prov.InstallCommand)
		}
	})

	t.Run("cdn mode without separate direct host emits --master-key, --no-pin and no broken fallback", func(t *testing.T) {
		configure(t, func(c *testAgentEndpointCfg) {
			c.publicBase = "https://xmb.example.com"
			c.directHost = ""
			c.connectMode = "cdn"
		})
		prov, err := nodeSvc.CreateAgentNode(NodeFormInput{Name: "n-cdn-only"}, "xmb.example.com", true)
		if err != nil {
			t.Fatalf("CreateAgentNode: %v", err)
		}
		if prov.ConnectMode != "cdn" || prov.UsePin || prov.CertSha256 != "" || prov.MasterPublicKey == "" || prov.InsecureSkipTLSVerify {
			t.Fatalf("unexpected cdn provision: %+v", prov)
		}
		if prov.MasterWsUrl != "wss://xmb.example.com/p/xmb-agent/ws" {
			t.Fatalf("MasterWsUrl = %q", prov.MasterWsUrl)
		}
		if len(prov.Fallbacks) != 0 {
			t.Fatalf("expected no fallback when webDomain matches publicBaseURL, got %+v", prov.Fallbacks)
		}
		if !strings.Contains(prov.InstallCommand, "--master-key '") || !strings.Contains(prov.InstallCommand, "--no-pin") || strings.Contains(prov.InstallCommand, " --pin ") || strings.Contains(prov.InstallCommand, "--insecure-tls") {
			t.Fatalf("InstallCommand = %s", prov.InstallCommand)
		}
	})

	t.Run("cdn mode with agentDirectHost includes direct fallback with --fallback-insecure-tls", func(t *testing.T) {
		configure(t, func(c *testAgentEndpointCfg) {
			c.publicBase = "https://xmb.example.com"
			c.directHost = "203.0.113.55"
			c.connectMode = "cdn"
		})
		prov, err := nodeSvc.CreateAgentNode(NodeFormInput{Name: "n-cdn-dual"}, "xmb.example.com", true)
		if err != nil {
			t.Fatalf("CreateAgentNode: %v", err)
		}
		if len(prov.Fallbacks) != 1 || prov.Fallbacks[0].MasterURL != "wss://203.0.113.55:20223/p/xmb-agent/ws" || prov.Fallbacks[0].CertSha256 != "" || !prov.Fallbacks[0].InsecureSkipTLSVerify {
			t.Fatalf("Fallbacks = %+v", prov.Fallbacks)
		}
		if !strings.Contains(prov.InstallCommand, "--master-key '") || !strings.Contains(prov.InstallCommand, "--no-pin") || !strings.Contains(prov.InstallCommand, "--fallback-master 'wss://203.0.113.55:20223/p/xmb-agent/ws' --fallback-no-pin --fallback-insecure-tls") {
			t.Fatalf("InstallCommand = %s", prov.InstallCommand)
		}
	})

	t.Run("master Ed25519 key persists stably across repeated reads", func(t *testing.T) {
		k1, err := settingSvc.GetMasterPublicKey()
		if err != nil {
			t.Fatalf("GetMasterPublicKey(1): %v", err)
		}
		k2, err := settingSvc.GetMasterPublicKey()
		if err != nil {
			t.Fatalf("GetMasterPublicKey(2): %v", err)
		}
		if k1 == "" || k1 != k2 {
			t.Fatalf("master public key not stable: %q vs %q", k1, k2)
		}
		view, err := settingSvc.GetAllSettingView()
		if err != nil {
			t.Fatalf("GetAllSettingView: %v", err)
		}
		if view.MasterPublicKey != k1 {
			t.Fatalf("view.MasterPublicKey = %q, want %q", view.MasterPublicKey, k1)
		}
	})

	t.Run("hello and heartbeat persist activeMasterUrl", func(t *testing.T) {
		prov, err := nodeSvc.CreateAgentNode(NodeFormInput{Name: "n-active-url"}, "xmb.example.com", true)
		if err != nil {
			t.Fatalf("CreateAgentNode: %v", err)
		}
		nodeSvc.HandleAgentHello(context.Background(), prov.Node.Id, "198.51.100.7", 12, agentproto.HelloPayload{
			AgentVersion:    "2.0.8",
			ActiveMasterURL: "wss://xmb.example.com/p/xmb-agent/ws",
		})
		got, err := nodeSvc.GetById(prov.Node.Id)
		if err != nil {
			t.Fatalf("GetById: %v", err)
		}
		if got.ActiveMasterURL != "wss://xmb.example.com/p/xmb-agent/ws" {
			t.Fatalf("ActiveMasterURL after hello = %q", got.ActiveMasterURL)
		}
		nodeSvc.HandleAgentHeartbeat(context.Background(), prov.Node.Id, "198.51.100.7", 10, agentproto.HeartbeatPayload{
			AgentVersion:    "2.0.8",
			ActiveMasterURL: "wss://203.0.113.55:20223/p/xmb-agent/ws",
		})
		got, err = nodeSvc.GetById(prov.Node.Id)
		if err != nil {
			t.Fatalf("GetById: %v", err)
		}
		if got.ActiveMasterURL != "wss://203.0.113.55:20223/p/xmb-agent/ws" {
			t.Fatalf("ActiveMasterURL after heartbeat = %q", got.ActiveMasterURL)
		}
	})
}
