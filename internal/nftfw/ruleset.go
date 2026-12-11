package nftfw

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
)

const (
	ActionAccept = "accept"
	ActionDrop   = "drop"

	ProtoTCP  = "tcp"
	ProtoUDP  = "udp"
	ProtoBoth = "both"
)

type RuleEntry struct {
	Action         string `json:"action" example:"accept"`
	Proto          string `json:"proto" example:"tcp"`
	PortFrom       int    `json:"portFrom" example:"443"`
	PortTo         int    `json:"portTo" example:"443"`
	RedirectToPort int    `json:"redirectToPort,omitempty" example:"0"`
	Source         string `json:"source,omitempty" example:""`
	Remark         string `json:"remark,omitempty" example:"VLESS-443"`
}

type BuildOptions struct {
	Enabled       bool        `json:"enabled"`
	IncludeSSH    bool        `json:"includeSsh"`
	SSHPort       int         `json:"sshPort"`
	PanelPort     int         `json:"panelPort,omitempty"`
	IncludeAuto   bool        `json:"includeAuto"`
	AutoRules     []RuleEntry `json:"autoRules,omitempty"`
	IncludeCustom bool        `json:"includeCustom"`
	CustomRules   []RuleEntry `json:"customRules,omitempty"`
}

func NormalizeRuleEntry(in RuleEntry) (RuleEntry, error) {
	action := strings.ToLower(strings.TrimSpace(in.Action))
	if action == "" {
		action = ActionAccept
	}
	if action != ActionAccept && action != ActionDrop {
		return RuleEntry{}, fmt.Errorf("invalid firewall action: %q", in.Action)
	}

	proto := strings.ToLower(strings.TrimSpace(in.Proto))
	if proto == "" {
		proto = ProtoTCP
	}
	if proto != ProtoTCP && proto != ProtoUDP && proto != ProtoBoth {
		return RuleEntry{}, fmt.Errorf("invalid firewall protocol: %q", in.Proto)
	}

	from := in.PortFrom
	to := in.PortTo
	if from > 0 && to == 0 {
		to = from
	}
	if from < 0 || from > 65535 || to < 0 || to > 65535 {
		return RuleEntry{}, errors.New("port must be between 0 and 65535")
	}
	if from == 0 && to > 0 {
		return RuleEntry{}, errors.New("portFrom is required when portTo is set")
	}
	if to < from {
		return RuleEntry{}, errors.New("portTo must be greater than or equal to portFrom")
	}

	src, _, err := normalizeSourceAddr(in.Source)
	if err != nil {
		return RuleEntry{}, err
	}
	if from == 0 && src == "" && action == ActionAccept {
		return RuleEntry{}, errors.New("accept rule must specify either port or source CIDR")
	}

	redirectTo := in.RedirectToPort
	if redirectTo != 0 {
		if redirectTo < 1 || redirectTo > 65535 {
			return RuleEntry{}, errors.New("redirectToPort must be between 1 and 65535")
		}
		if action != ActionAccept || proto != ProtoUDP || from < 1 {
			return RuleEntry{}, errors.New("redirectToPort is only supported on UDP accept port rules")
		}
	}

	return RuleEntry{
		Action:         action,
		Proto:          proto,
		PortFrom:       from,
		PortTo:         to,
		RedirectToPort: redirectTo,
		Source:         src,
		Remark:         strings.TrimSpace(in.Remark),
	}, nil
}

func normalizeSourceAddr(raw string) (normalized string, isIPv6 bool, err error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.EqualFold(trimmed, "any") || strings.EqualFold(trimmed, "anywhere") {
		return "", false, nil
	}
	if strings.Contains(trimmed, "/") {
		ip, ipNet, parseErr := net.ParseCIDR(trimmed)
		if parseErr != nil || ip == nil || ipNet == nil {
			return "", false, fmt.Errorf("invalid source CIDR: %q", raw)
		}
		return ipNet.String(), ip.To4() == nil, nil
	}
	ip := net.ParseIP(trimmed)
	if ip == nil {
		return "", false, fmt.Errorf("invalid source IP: %q", raw)
	}
	return ip.String(), ip.To4() == nil, nil
}

func FlushOnlyRuleset() string {
	return "table inet xmb {}\ndelete table inet xmb\n"
}

func BuildRuleset(opts BuildOptions) (string, string, error) {
	if !opts.Enabled {
		rs := FlushOnlyRuleset()
		return rs, HashRuleset(rs), nil
	}

	var b strings.Builder
	b.WriteString("table inet xmb {}\n")
	b.WriteString("delete table inet xmb\n")
	b.WriteString("table inet xmb {\n")
	b.WriteString("  chain input {\n")
	b.WriteString("    type filter hook input priority 0; policy drop;\n")
	b.WriteString("    ct state established,related accept\n")
	b.WriteString("    iif lo accept\n")
	b.WriteString("    meta l4proto { icmp, ipv6-icmp } accept\n")

	emitted := make(map[string]struct{})
	writeUnique := func(stmt string) {
		if _, exists := emitted[stmt]; exists {
			return
		}
		emitted[stmt] = struct{}{}
		b.WriteString("    ")
		b.WriteString(stmt)
		b.WriteByte('\n')
	}

	if opts.IncludeSSH {
		sshPort := opts.SSHPort
		if sshPort < 1 || sshPort > 65535 {
			sshPort = 22
		}
		writeUnique(fmt.Sprintf("tcp dport %d accept", sshPort))
		if opts.PanelPort >= 1 && opts.PanelPort <= 65535 && opts.PanelPort != sshPort {
			writeUnique(fmt.Sprintf("tcp dport %d accept", opts.PanelPort))
		}
	}

	var preroutingStmts []string
	seenPrerouting := make(map[string]struct{})

	if opts.IncludeAuto {
		for _, r := range opts.AutoRules {
			stmts, err := renderRuleStatements(r)
			if err != nil {
				return "", "", err
			}
			for _, st := range stmts {
				writeUnique(st)
			}
			redirectStmt, err := renderPreroutingRedirectStatement(r)
			if err != nil {
				return "", "", err
			}
			if redirectStmt != "" {
				if _, dup := seenPrerouting[redirectStmt]; !dup {
					seenPrerouting[redirectStmt] = struct{}{}
					preroutingStmts = append(preroutingStmts, redirectStmt)
				}
			}
		}
	}

	if opts.IncludeCustom {
		for _, r := range opts.CustomRules {
			stmts, err := renderRuleStatements(r)
			if err != nil {
				return "", "", err
			}
			for _, st := range stmts {
				writeUnique(st)
			}
		}
	}

	b.WriteString("  }\n")
	if len(preroutingStmts) > 0 {
		b.WriteString("  chain prerouting {\n")
		b.WriteString("    type nat hook prerouting priority dstnat; policy accept;\n")
		for _, st := range preroutingStmts {
			b.WriteString("    ")
			b.WriteString(st)
			b.WriteByte('\n')
		}
		b.WriteString("  }\n")
	}
	b.WriteString("}\n")
	ruleset := b.String()
	return ruleset, HashRuleset(ruleset), nil
}

func renderRuleStatements(entry RuleEntry) ([]string, error) {
	norm, err := NormalizeRuleEntry(entry)
	if err != nil {
		return nil, err
	}
	src, isV6, err := normalizeSourceAddr(norm.Source)
	if err != nil {
		return nil, err
	}

	srcPrefix := ""
	if src != "" {
		if isV6 {
			srcPrefix = "ip6 saddr " + src + " "
		} else {
			srcPrefix = "ip saddr " + src + " "
		}
	}

	if norm.PortFrom == 0 {
		switch norm.Proto {
		case ProtoTCP:
			return []string{fmt.Sprintf("%smeta l4proto tcp %s", srcPrefix, norm.Action)}, nil
		case ProtoUDP:
			return []string{fmt.Sprintf("%smeta l4proto udp %s", srcPrefix, norm.Action)}, nil
		default:
			if srcPrefix == "" {
				return nil, errors.New("wildcard rule without source or port is not allowed")
			}
			return []string{fmt.Sprintf("%s%s", strings.TrimSpace(srcPrefix), norm.Action)}, nil
		}
	}

	portExpr := strconv.Itoa(norm.PortFrom)
	if norm.PortTo > norm.PortFrom {
		portExpr = fmt.Sprintf("%d-%d", norm.PortFrom, norm.PortTo)
	}

	switch norm.Proto {
	case ProtoTCP:
		return []string{fmt.Sprintf("%stcp dport %s %s", srcPrefix, portExpr, norm.Action)}, nil
	case ProtoUDP:
		return []string{fmt.Sprintf("%sudp dport %s %s", srcPrefix, portExpr, norm.Action)}, nil
	default:
		return []string{
			fmt.Sprintf("%stcp dport %s %s", srcPrefix, portExpr, norm.Action),
			fmt.Sprintf("%sudp dport %s %s", srcPrefix, portExpr, norm.Action),
		}, nil
	}
}

func renderPreroutingRedirectStatement(entry RuleEntry) (string, error) {
	if entry.RedirectToPort == 0 {
		return "", nil
	}
	norm, err := NormalizeRuleEntry(entry)
	if err != nil {
		return "", err
	}
	src, isV6, err := normalizeSourceAddr(norm.Source)
	if err != nil {
		return "", err
	}
	srcPrefix := ""
	if src != "" {
		if isV6 {
			srcPrefix = "ip6 saddr " + src + " "
		} else {
			srcPrefix = "ip saddr " + src + " "
		}
	}
	portExpr := strconv.Itoa(norm.PortFrom)
	if norm.PortTo > norm.PortFrom {
		portExpr = fmt.Sprintf("%d-%d", norm.PortFrom, norm.PortTo)
	}
	return fmt.Sprintf("%sudp dport %s redirect to :%d", srcPrefix, portExpr, norm.RedirectToPort), nil
}

func HashRuleset(ruleset string) string {
	trimmed := strings.TrimSpace(ruleset)
	if trimmed == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(trimmed))
	return hex.EncodeToString(sum[:])
}
