package agentproto

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"strings"

	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

const (
	ProtocolVersion = 2

	KindHello      = "hello"
	KindHeartbeat  = "heartbeat"
	KindRequest    = "req"
	KindResponse   = "resp"
	KindTraffic    = "traffic"
	KindTrafficAck = "traffic_ack"
	KindClientIPs  = "client_ips"

	MethodSyncConfig    = "sync_config"
	MethodAddInbound    = "add_inbound"
	MethodDelInbound    = "del_inbound"
	MethodUpdateInbound = "update_inbound"
	MethodAddUser       = "add_user"
	MethodRemoveUser    = "remove_user"
	MethodUpdateUser    = "update_user"
	MethodDropUsers     = "drop_users"
	MethodKickUsers     = "kick_users"
	MethodUpgradeXray   = "upgrade_xray"
	MethodRestartXray   = "restart_xray"
	MethodListTags      = "list_tags"
)

type Envelope struct {
	Version int             `json:"v"`
	Kind    string          `json:"kind"`
	ID      string          `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	OK      bool            `json:"ok,omitempty"`
	Error   string          `json:"error,omitempty"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

type HelloPayload struct {
	NodeGuid        string   `json:"nodeGuid"`
	AgentVersion    string   `json:"agentVersion"`
	XrayVersion     string   `json:"xrayVersion"`
	XrayState       string   `json:"xrayState"`
	XrayError       string   `json:"xrayError,omitempty"`
	AppliedRev      int64    `json:"appliedRev"`
	InboundTags     []string `json:"inboundTags,omitempty"`
	OS              string   `json:"os,omitempty"`
	FirewallBackend string   `json:"firewallBackend,omitempty"`
	FirewallHash    string   `json:"firewallHash,omitempty"`
}

type HeartbeatPayload struct {
	NodeGuid        string   `json:"nodeGuid"`
	AgentVersion    string   `json:"agentVersion"`
	XrayVersion     string   `json:"xrayVersion"`
	XrayState       string   `json:"xrayState"`
	XrayError       string   `json:"xrayError,omitempty"`
	AppliedRev      int64    `json:"appliedRev"`
	InboundTags     []string `json:"inboundTags,omitempty"`
	OS              string   `json:"os,omitempty"`
	FirewallBackend string   `json:"firewallBackend,omitempty"`
	FirewallHash    string   `json:"firewallHash,omitempty"`
}

type ProbeTarget struct {
	ForwardID int    `json:"forwardId"`
	Host      string `json:"host"`
	Port      int    `json:"port"`
}

type SyncConfigRequest struct {
	ConfigRev int64         `json:"configRev"`
	Config    *xray.Config  `json:"config"`
	Probes    []ProbeTarget `json:"probes,omitempty"`
}

type SyncConfigResult struct {
	AppliedRev  int64    `json:"appliedRev"`
	InboundTags []string `json:"inboundTags,omitempty"`
	XrayState   string   `json:"xrayState"`
	XrayError   string   `json:"xrayError,omitempty"`
}

type InboundMutationRequest struct {
	ConfigRev int64               `json:"configRev,omitempty"`
	Inbound   *xray.InboundConfig `json:"inbound"`
}

type DelInboundRequest struct {
	ConfigRev int64  `json:"configRev,omitempty"`
	Tag       string `json:"tag"`
}

type UpdateInboundRequest struct {
	ConfigRev int64               `json:"configRev,omitempty"`
	OldTag    string              `json:"oldTag"`
	Enable    bool                `json:"enable"`
	Inbound   *xray.InboundConfig `json:"inbound,omitempty"`
}

type AddUserRequest struct {
	ConfigRev int64          `json:"configRev,omitempty"`
	Protocol  string         `json:"protocol"`
	Tag       string         `json:"tag"`
	User      map[string]any `json:"user"`
}

type RemoveUserRequest struct {
	ConfigRev int64  `json:"configRev,omitempty"`
	Tag       string `json:"tag"`
	Email     string `json:"email"`
}

type UpdateUserRequest struct {
	ConfigRev int64          `json:"configRev,omitempty"`
	Protocol  string         `json:"protocol"`
	Tag       string         `json:"tag"`
	OldEmail  string         `json:"oldEmail"`
	Enable    bool           `json:"enable"`
	User      map[string]any `json:"user,omitempty"`
}

type MutationResult struct {
	AppliedRev int64 `json:"appliedRev"`
}

type ListTagsResult struct {
	Tags       []string `json:"tags"`
	AppliedRev int64    `json:"appliedRev"`
}

type TrafficSamplePayload struct {
	SampleUUID     string                `json:"sampleUuid,omitempty"`
	NodeGuid       string                `json:"nodeGuid,omitempty"`
	Traffics       []*xray.Traffic       `json:"traffics,omitempty"`
	ClientTraffics []*xray.ClientTraffic `json:"clientTraffics,omitempty"`
	OnlineUsers    []xray.OnlineUser     `json:"onlineUsers,omitempty"`
}

type TrafficAckPayload struct {
	SampleUUID string `json:"sampleUuid"`
}

type DropUsersRequest struct {
	ConfigRev    int64    `json:"configRev,omitempty"`
	Tag          string   `json:"tag"`
	Emails       []string `json:"emails"`
	DropSessions bool     `json:"dropSessions,omitempty"`
}

type KickUsersRequest struct {
	Emails    []string `json:"emails"`
	BannedIPs []string `json:"bannedIps,omitempty"`
}

type UpgradeXrayRequest struct {
	Version string `json:"version"`
}

type UpgradeXrayResult struct {
	XrayVersion string `json:"xrayVersion"`
	XrayState   string `json:"xrayState"`
	XrayError   string `json:"xrayError,omitempty"`
}

func HashToken(plain string) string {
	trimmed := strings.TrimSpace(plain)
	if trimmed == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(trimmed))
	return hex.EncodeToString(sum[:])
}

func MatchTokenHash(plain, expectedHexHash string) bool {
	if plain == "" || expectedHexHash == "" {
		return false
	}
	got := HashToken(plain)
	if len(got) != len(expectedHexHash) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(expectedHexHash)) == 1
}

func GenerateToken() (plain string, prefix string, hash string, err error) {
	buf := make([]byte, 24)
	if _, err = rand.Read(buf); err != nil {
		return "", "", "", err
	}
	plain = "xmbt_" + hex.EncodeToString(buf)
	prefix = plain[:12]
	hash = HashToken(plain)
	return plain, prefix, hash, nil
}

func MarshalEnvelope(kind, id, method string, ok bool, errMsg string, payload any) ([]byte, error) {
	var raw json.RawMessage
	if payload != nil {
		b, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		raw = b
	}
	env := Envelope{
		Version: ProtocolVersion,
		Kind:    kind,
		ID:      id,
		Method:  method,
		OK:      ok,
		Error:   errMsg,
		Payload: raw,
	}
	return json.Marshal(env)
}
