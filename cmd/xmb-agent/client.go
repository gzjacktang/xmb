package main

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/host"
	"github.com/shirou/gopsutil/v4/mem"
	gopsnet "github.com/shirou/gopsutil/v4/net"

	"github.com/mhsanaei/3x-ui/v3/internal/agentproto"
	"github.com/mhsanaei/3x-ui/v3/internal/config"
)

const (
	heartbeatInterval = 10 * time.Second
	trafficInterval   = 5 * time.Second
	readDeadlineWait  = 50 * time.Second
	writeDeadlineWait = 15 * time.Second
	maxAgentFrameSize = 32 << 20
)

type AgentClient struct {
	cfg        *AgentConfig
	supervisor *XraySupervisor
	startedAt  time.Time

	netMu      sync.Mutex
	lastNetAt  time.Time
	lastBytesS uint64
	lastBytesR uint64

	trafficMu     sync.Mutex
	pendingSample *agentproto.TrafficSamplePayload
	lastHadOnline bool
}

func NewAgentClient(cfg *AgentConfig, sup *XraySupervisor) *AgentClient {
	return &AgentClient{
		cfg:        cfg,
		supervisor: sup,
		startedAt:  time.Now(),
	}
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

	go c.heartbeatLoop(sessCtx, writeFrame)
	go c.trafficLoop(sessCtx, writeFrame)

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

func (c *AgentClient) sendHello(writeFrame func([]byte) error) error {
	guid, rev, xrayVer, xrayState, xrayErr, tags := c.supervisor.SnapshotStatus()
	cpuPct, memPct, netUp, netDown, uptime := c.collectSystemMetrics()
	hello := agentproto.HelloPayload{
		NodeGuid:     guid,
		AgentVersion: config.GetPanelVersion(),
		XrayVersion:  xrayVer,
		XrayState:    xrayState,
		XrayError:    xrayErr,
		AppliedRev:   rev,
		InboundTags:  tags,
		UptimeSecs:   uptime,
		CpuPct:       cpuPct,
		MemPct:       memPct,
		NetUp:        netUp,
		NetDown:      netDown,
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
			cpuPct, memPct, netUp, netDown, uptime := c.collectSystemMetrics()
			hb := agentproto.HeartbeatPayload{
				NodeGuid:     guid,
				AgentVersion: config.GetPanelVersion(),
				XrayVersion:  xrayVer,
				XrayState:    xrayState,
				XrayError:    xrayErr,
				AppliedRev:   rev,
				InboundTags:  tags,
				UptimeSecs:   uptime,
				CpuPct:       cpuPct,
				MemPct:       memPct,
				NetUp:        netUp,
				NetDown:      netDown,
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
	case agentproto.MethodRestartXray:
		rev, err := c.supervisor.RestartXray()
		return agentproto.MutationResult{AppliedRev: rev}, err
	case agentproto.MethodListTags:
		_, rev, _, _, _, tags := c.supervisor.SnapshotStatus()
		return agentproto.ListTagsResult{Tags: tags, AppliedRev: rev}, nil
	default:
		return nil, errors.New("unsupported method: " + method)
	}
}

func (c *AgentClient) collectSystemMetrics() (cpuPct float64, memPct float64, netUp uint64, netDown uint64, uptimeSecs uint64) {
	if pcts, err := cpu.Percent(0, false); err == nil && len(pcts) > 0 {
		cpuPct = pcts[0]
	}
	if vm, err := mem.VirtualMemory(); err == nil && vm != nil {
		memPct = vm.UsedPercent
	}
	if up, err := host.Uptime(); err == nil && up > 0 {
		uptimeSecs = up
	} else {
		uptimeSecs = uint64(time.Since(c.startedAt).Seconds())
	}

	if counters, err := gopsnet.IOCounters(true); err == nil {
		var totalSent, totalRecv uint64
		for _, nic := range counters {
			name := strings.ToLower(nic.Name)
			if name == "lo" || strings.HasPrefix(name, "lo") || strings.HasPrefix(name, "docker") || strings.HasPrefix(name, "veth") {
				continue
			}
			totalSent += nic.BytesSent
			totalRecv += nic.BytesRecv
		}
		now := time.Now()
		c.netMu.Lock()
		if !c.lastNetAt.IsZero() {
			elapsed := now.Sub(c.lastNetAt).Seconds()
			if elapsed > 0.2 {
				if totalSent >= c.lastBytesS {
					netUp = uint64(float64(totalSent-c.lastBytesS) / elapsed)
				}
				if totalRecv >= c.lastBytesR {
					netDown = uint64(float64(totalRecv-c.lastBytesR) / elapsed)
				}
			}
		}
		c.lastNetAt = now
		c.lastBytesS = totalSent
		c.lastBytesR = totalRecv
		c.netMu.Unlock()
	}
	return cpuPct, memPct, netUp, netDown, uptimeSecs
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
