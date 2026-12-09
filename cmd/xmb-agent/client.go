package main

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"

	"github.com/mhsanaei/3x-ui/v3/internal/agentproto"
	"github.com/mhsanaei/3x-ui/v3/internal/config"
	"github.com/mhsanaei/3x-ui/v3/internal/tcping"
)

const (
	heartbeatInterval = 10 * time.Second
	trafficInterval   = 5 * time.Second
	probeInterval     = 30 * time.Second
	readDeadlineWait  = 50 * time.Second
	writeDeadlineWait = 15 * time.Second
	maxAgentFrameSize = 32 << 20
)

type AgentClient struct {
	cfg        *AgentConfig
	supervisor *XraySupervisor
	upgrader   *AgentUpgrader
	hostOS     string

	trafficMu     sync.Mutex
	pendingSample *agentproto.TrafficSamplePayload
	lastHadOnline bool
}

func NewAgentClient(cfg *AgentConfig, sup *XraySupervisor, upgrader *AgentUpgrader) *AgentClient {
	return &AgentClient{
		cfg:        cfg,
		supervisor: sup,
		upgrader:   upgrader,
		hostOS:     detectHostOS(),
	}
}

func detectHostOS() string {
	for _, path := range []string{"/etc/os-release", "/usr/lib/os-release"} {
		raw, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		var pretty, id, version string
		for line := range strings.SplitSeq(string(raw), "\n") {
			line = strings.TrimSpace(line)
			if v, ok := strings.CutPrefix(line, "PRETTY_NAME="); ok {
				pretty = strings.Trim(v, `"'`)
			} else if v, ok := strings.CutPrefix(line, "ID="); ok {
				id = strings.Trim(v, `"'`)
			} else if v, ok := strings.CutPrefix(line, "VERSION_ID="); ok {
				version = strings.Trim(v, `"'`)
			}
		}
		if pretty != "" {
			return pretty
		}
		if id != "" {
			if version != "" {
				return id + " " + version
			}
			return id
		}
	}
	return runtime.GOOS + "/" + runtime.GOARCH
}

func (c *AgentClient) Run(ctx context.Context) error {
	tlsCfg, err := agentproto.BuildMasterTLSConfig(c.cfg.CertSha256)
	if err != nil {
		return err
	}

	dialer := websocket.Dialer{
		HandshakeTimeout:  15 * time.Second,
		ReadBufferSize:    65536,
		WriteBufferSize:   65536,
		EnableCompression: true,
		TLSClientConfig:   tlsCfg,
	}

	attempt := 0
	for {
		if ctx.Err() != nil {
			return nil
		}
		err := c.connectAndServe(ctx, &dialer)
		if ctx.Err() != nil {
			return nil
		}
		if err != nil {
			log.Printf("xmb-agent: session disconnected: %v", err)
		}
		backoff := computeBackoff(attempt)
		attempt++
		timer := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil
		case <-timer.C:
		}
	}
}

func (c *AgentClient) connectAndServe(ctx context.Context, dialer *websocket.Dialer) error {
	headers := http.Header{}
	headers.Set("Authorization", "Bearer "+strings.TrimSpace(c.cfg.NodeToken))
	headers.Set("User-Agent", "xmb-agent/"+config.GetPanelVersion())

	dialCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	conn, resp, err := dialer.DialContext(dialCtx, c.cfg.MasterURL, headers)
	cancel()
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close()
	}
	if err != nil {
		return err
	}
	log.Printf("xmb-agent: connected to master %s", c.cfg.MasterURL)

	var writeMu sync.Mutex
	writeFrame := func(data []byte) error {
		writeMu.Lock()
		defer writeMu.Unlock()
		_ = conn.SetWriteDeadline(time.Now().Add(writeDeadlineWait))
		return conn.WriteMessage(websocket.TextMessage, data)
	}

	conn.SetReadLimit(maxAgentFrameSize)
	_ = conn.SetReadDeadline(time.Now().Add(readDeadlineWait))
	conn.SetPingHandler(func(appData string) error {
		_ = conn.SetReadDeadline(time.Now().Add(readDeadlineWait))
		writeMu.Lock()
		defer writeMu.Unlock()
		return conn.WriteControl(websocket.PongMessage, []byte(appData), time.Now().Add(writeDeadlineWait))
	})
	conn.SetPongHandler(func(string) error {
		_ = conn.SetReadDeadline(time.Now().Add(readDeadlineWait))
		return nil
	})

	sessCtx, sessCancel := context.WithCancel(ctx)
	defer func() {
		sessCancel()
		writeMu.Lock()
		_ = conn.Close()
		writeMu.Unlock()
	}()

	go func() {
		<-sessCtx.Done()
		writeMu.Lock()
		_ = conn.Close()
		writeMu.Unlock()
	}()

	if err := c.sendHello(writeFrame); err != nil {
		return err
	}
	_ = c.flushPendingTraffic(writeFrame)

	go c.watchSessionStable(sessCtx)
	go c.heartbeatLoop(sessCtx, writeFrame)
	go c.trafficLoop(sessCtx, writeFrame)
	go c.probeLoop(sessCtx, writeFrame)

	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			return err
		}
		_ = conn.SetReadDeadline(time.Now().Add(readDeadlineWait))

		var env agentproto.Envelope
		if err := json.Unmarshal(raw, &env); err != nil {
			continue
		}
		switch env.Kind {
		case agentproto.KindRequest:
			go c.handleRPC(env, writeFrame)
		case agentproto.KindTrafficAck:
			var ack agentproto.TrafficAckPayload
			if json.Unmarshal(env.Payload, &ack) == nil && ack.SampleUUID != "" {
				c.ackTrafficSample(ack.SampleUUID)
			}
		}
	}
}

func (c *AgentClient) watchSessionStable(ctx context.Context) {
	if c.upgrader == nil {
		return
	}
	timer := time.NewTimer(agentUpgradeStableSession)
	defer timer.Stop()
	select {
	case <-ctx.Done():
	case <-timer.C:
		c.upgrader.MarkSessionStable()
	}
}

func (c *AgentClient) upgradeError() string {
	if c.upgrader == nil {
		return ""
	}
	return c.upgrader.LastError()
}

func (c *AgentClient) sendHello(writeFrame func([]byte) error) error {
	guid, rev, xrayVer, xrayState, xrayErr, tags := c.supervisor.SnapshotStatus()
	fwBackend, fwHash, sshPort := c.supervisor.FirewallBackendAndHash()
	hello := agentproto.HelloPayload{
		NodeGuid:        guid,
		AgentVersion:    config.GetPanelVersion(),
		XrayVersion:     xrayVer,
		XrayState:       xrayState,
		XrayError:       xrayErr,
		AppliedRev:      rev,
		InboundTags:     tags,
		OS:              c.hostOS,
		FirewallBackend: fwBackend,
		FirewallHash:    fwHash,
		SSHPort:         sshPort,
		UpgradeError:    c.upgradeError(),
	}
	wire, err := agentproto.MarshalEnvelope(agentproto.KindHello, "", "", true, "", hello)
	if err != nil {
		return err
	}
	return writeFrame(wire)
}

func (c *AgentClient) heartbeatLoop(ctx context.Context, writeFrame func([]byte) error) {
	ticker := time.NewTicker(heartbeatInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			guid, rev, xrayVer, xrayState, xrayErr, tags := c.supervisor.SnapshotStatus()
			fwBackend, fwHash, sshPort := c.supervisor.FirewallBackendAndHash()
			hb := agentproto.HeartbeatPayload{
				NodeGuid:        guid,
				AgentVersion:    config.GetPanelVersion(),
				XrayVersion:     xrayVer,
				XrayState:       xrayState,
				XrayError:       xrayErr,
				AppliedRev:      rev,
				InboundTags:     tags,
				OS:              c.hostOS,
				FirewallBackend: fwBackend,
				FirewallHash:    fwHash,
				SSHPort:         sshPort,
			}
			wire, err := agentproto.MarshalEnvelope(agentproto.KindHeartbeat, "", "", true, "", hb)
			if err != nil {
				continue
			}
			if err := writeFrame(wire); err != nil {
				return
			}
		}
	}
}

func (c *AgentClient) handleRPC(env agentproto.Envelope, writeFrame func([]byte) error) {
	payload, err := c.dispatchMethod(env.Method, env.Payload)
	errMsg := ""
	ok := true
	if err != nil {
		ok = false
		errMsg = err.Error()
	}
	resp, mErr := agentproto.MarshalEnvelope(agentproto.KindResponse, env.ID, env.Method, ok, errMsg, payload)
	if mErr != nil {
		return
	}
	_ = writeFrame(resp)
}

func (c *AgentClient) dispatchMethod(method string, raw json.RawMessage) (any, error) {
	switch method {
	case agentproto.MethodSyncConfig:
		var req agentproto.SyncConfigRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		return c.supervisor.ApplySyncConfig(req)
	case agentproto.MethodAddInbound:
		var req agentproto.InboundMutationRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		rev, err := c.supervisor.AddInbound(req)
		return agentproto.MutationResult{AppliedRev: rev}, err
	case agentproto.MethodDelInbound:
		var req agentproto.DelInboundRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		rev, err := c.supervisor.DelInbound(req)
		return agentproto.MutationResult{AppliedRev: rev}, err
	case agentproto.MethodUpdateInbound:
		var req agentproto.UpdateInboundRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		rev, err := c.supervisor.UpdateInbound(req)
		return agentproto.MutationResult{AppliedRev: rev}, err
	case agentproto.MethodAddUser:
		var req agentproto.AddUserRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		rev, err := c.supervisor.AddUser(req)
		return agentproto.MutationResult{AppliedRev: rev}, err
	case agentproto.MethodRemoveUser:
		var req agentproto.RemoveUserRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		rev, err := c.supervisor.RemoveUser(req)
		return agentproto.MutationResult{AppliedRev: rev}, err
	case agentproto.MethodUpdateUser:
		var req agentproto.UpdateUserRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		rev, err := c.supervisor.UpdateUser(req)
		return agentproto.MutationResult{AppliedRev: rev}, err
	case agentproto.MethodDropUsers:
		var req agentproto.DropUsersRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		rev, err := c.supervisor.DropUsers(req)
		return agentproto.MutationResult{AppliedRev: rev}, err
	case agentproto.MethodKickUsers:
		var req agentproto.KickUsersRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		return struct{}{}, c.supervisor.KickUsers(req)
	case agentproto.MethodUpgradeXray:
		var req agentproto.UpgradeXrayRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		return c.supervisor.UpgradeXray(req)
	case agentproto.MethodUpgradeAgent:
		if c.upgrader == nil {
			return nil, errors.New("agent self-upgrade is not available")
		}
		var req agentproto.UpgradeAgentRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		return c.upgrader.Upgrade(context.Background(), req)
	case agentproto.MethodRestartXray:
		rev, err := c.supervisor.RestartXray()
		return agentproto.MutationResult{AppliedRev: rev}, err
	case agentproto.MethodListTags:
		_, rev, _, _, _, tags := c.supervisor.SnapshotStatus()
		return agentproto.ListTagsResult{Tags: tags, AppliedRev: rev}, nil
	case agentproto.MethodTestConfig:
		var req agentproto.TestConfigRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		return c.supervisor.TestConfig(req)
	case agentproto.MethodTestOutbound:
		var req agentproto.TestOutboundRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		return c.supervisor.TestOutbound(req)
	case agentproto.MethodScanReality:
		var req agentproto.ScanRealityRequest
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &req); err != nil {
				return nil, err
			}
		}
		return c.supervisor.ScanReality(req)
	case agentproto.MethodTailLog:
		var req agentproto.TailLogRequest
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &req); err != nil {
				return nil, err
			}
		}
		return c.supervisor.TailLog(req)
	case agentproto.MethodGetFirewall:
		return c.supervisor.GetFirewall()
	case agentproto.MethodApplyFirewall:
		var req agentproto.ApplyFirewallRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, err
		}
		return c.supervisor.ApplyFirewall(req)
	case agentproto.MethodConfirmFirewall:
		var req agentproto.ConfirmFirewallRequest
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &req); err != nil {
				return nil, err
			}
		}
		return c.supervisor.ConfirmFirewall(req)
	case agentproto.MethodRollbackFirewall:
		return c.supervisor.RollbackFirewall()
	default:
		return nil, errors.New("unsupported method: " + method)
	}
}

func (c *AgentClient) ackTrafficSample(sampleUUID string) {
	c.trafficMu.Lock()
	if c.pendingSample != nil && c.pendingSample.SampleUUID == sampleUUID {
		c.pendingSample = nil
	}
	c.trafficMu.Unlock()
}

func (c *AgentClient) flushPendingTraffic(writeFrame func([]byte) error) error {
	c.trafficMu.Lock()
	pending := c.pendingSample
	c.trafficMu.Unlock()
	if pending == nil {
		return nil
	}
	wire, err := agentproto.MarshalEnvelope(agentproto.KindTraffic, "", "", true, "", pending)
	if err != nil {
		return err
	}
	return writeFrame(wire)
}

func (c *AgentClient) trafficLoop(ctx context.Context, writeFrame func([]byte) error) {
	ticker := time.NewTicker(trafficInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := c.pollAndSendTraffic(writeFrame); err != nil {
				return
			}
		}
	}
}

func (c *AgentClient) pollAndSendTraffic(writeFrame func([]byte) error) error {
	c.trafficMu.Lock()
	pending := c.pendingSample
	c.trafficMu.Unlock()

	if pending != nil {
		wire, err := agentproto.MarshalEnvelope(agentproto.KindTraffic, "", "", true, "", pending)
		if err != nil {
			return nil
		}
		return writeFrame(wire)
	}

	traffics, clients, online, guid, running, err := c.supervisor.CollectTrafficSample()
	if err != nil || !running {
		return nil
	}

	hasDelta := len(traffics) > 0 || len(clients) > 0
	hasOnline := len(online) > 0

	c.trafficMu.Lock()
	wasOnline := c.lastHadOnline
	c.lastHadOnline = hasOnline
	var sample *agentproto.TrafficSamplePayload
	if hasDelta {
		sample = &agentproto.TrafficSamplePayload{
			SampleUUID:     uuid.NewString(),
			NodeGuid:       guid,
			Traffics:       traffics,
			ClientTraffics: clients,
			OnlineUsers:    online,
		}
		c.pendingSample = sample
	} else if hasOnline || wasOnline {
		sample = &agentproto.TrafficSamplePayload{
			NodeGuid:    guid,
			OnlineUsers: online,
		}
	}
	c.trafficMu.Unlock()

	if sample == nil {
		return nil
	}
	wire, mErr := agentproto.MarshalEnvelope(agentproto.KindTraffic, "", "", true, "", sample)
	if mErr != nil {
		return nil
	}
	return writeFrame(wire)
}

func (c *AgentClient) probeLoop(ctx context.Context, writeFrame func([]byte) error) {
	ticker := time.NewTicker(probeInterval)
	defer ticker.Stop()

	wakeCh := c.supervisor.ProbeWake()
	runOnce := func() error {
		targets := c.supervisor.ProbeTargets()
		if len(targets) == 0 {
			return nil
		}
		probeCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		results := tcping.ProbeBatch(probeCtx, targets, tcping.DefaultDialTimeout)
		cancel()
		if ctx.Err() != nil || len(results) == 0 {
			return nil
		}
		wire, err := agentproto.MarshalEnvelope(agentproto.KindProbe, "", "", true, "", results)
		if err != nil {
			return nil
		}
		return writeFrame(wire)
	}

	if len(c.supervisor.ProbeTargets()) > 0 {
		if err := runOnce(); err != nil {
			return
		}
	}

	for {
		select {
		case <-ctx.Done():
			return
		case <-wakeCh:
			if err := runOnce(); err != nil {
				return
			}
		case <-ticker.C:
			if err := runOnce(); err != nil {
				return
			}
		}
	}
}

func computeBackoff(attempt int) time.Duration {
	if attempt < 0 {
		attempt = 0
	}
	if attempt > 5 {
		attempt = 5
	}
	base := time.Second << attempt
	if base > 30*time.Second {
		base = 30 * time.Second
	}
	var b [2]byte
	_, _ = rand.Read(b[:])
	jitter := time.Duration(binary.LittleEndian.Uint16(b[:])%1000) * time.Millisecond
	return base + jitter
}
