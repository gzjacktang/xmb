package nftfw

import (
	"bufio"
	"net"
	"regexp"
	"strconv"
	"strings"
)

var ufwNumberedLineRE = regexp.MustCompile(`^\[\s*(\d+)\]\s+(.+?)\s+(ALLOW|DENY|REJECT|LIMIT)\s+(IN|OUT)\s+(.+)$`)

type UFWParsedRule struct {
	Number   int    `json:"number" example:"1"`
	Raw      string `json:"raw" example:"[ 1] 22/tcp ALLOW IN Anywhere"`
	Action   string `json:"action" example:"accept"`
	Proto    string `json:"proto" example:"tcp"`
	PortFrom int    `json:"portFrom" example:"22"`
	PortTo   int    `json:"portTo" example:"22"`
	Source   string `json:"source,omitempty" example:""`
	Remark   string `json:"remark,omitempty" example:"UFW 导入"`
}

func ParseUFWNumberedStatus(output string) (active bool, rules []UFWParsedRule) {
	lower := strings.ToLower(output)
	if strings.Contains(lower, "status: active") {
		active = true
	}

	seen := make(map[string]struct{})
	scanner := bufio.NewScanner(strings.NewReader(output))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || !strings.HasPrefix(line, "[") {
			continue
		}
		m := ufwNumberedLineRE.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		direction := strings.ToUpper(strings.TrimSpace(m[4]))
		if direction != "IN" {
			continue
		}
		num, _ := strconv.Atoi(m[1])
		toField := strings.TrimSpace(m[2])
		verb := strings.ToUpper(strings.TrimSpace(m[3]))
		fromField := strings.TrimSpace(m[5])

		action := ActionAccept
		if verb == "DENY" || verb == "REJECT" {
			action = ActionDrop
		}

		portFrom, portTo, proto, ok := parseUFWTargetSpec(toField)
		if !ok {
			continue
		}
		source := parseUFWSourceField(fromField)

		dedupKey := action + "|" + proto + "|" + strconv.Itoa(portFrom) + "-" + strconv.Itoa(portTo) + "|" + source
		if _, dup := seen[dedupKey]; dup {
			continue
		}
		seen[dedupKey] = struct{}{}

		rules = append(rules, UFWParsedRule{
			Number:   num,
			Raw:      line,
			Action:   action,
			Proto:    proto,
			PortFrom: portFrom,
			PortTo:   portTo,
			Source:   source,
			Remark:   "从 UFW 导入 (" + cleanV6Suffix(toField) + ")",
		})
	}
	if rules == nil {
		rules = []UFWParsedRule{}
	}
	return active, rules
}

func cleanV6Suffix(s string) string {
	trimmed := strings.TrimSpace(s)
	trimmed = strings.TrimSpace(strings.TrimSuffix(trimmed, "(v6)"))
	return trimmed
}

func parseUFWTargetSpec(to string) (portFrom int, portTo int, proto string, ok bool) {
	cleaned := cleanV6Suffix(to)
	if cleaned == "" {
		return 0, 0, "", false
	}
	switch strings.ToLower(cleaned) {
	case "openssh", "ssh":
		return 22, 22, ProtoTCP, true
	case "http", "www":
		return 80, 80, ProtoTCP, true
	case "https", "www secure":
		return 443, 443, ProtoTCP, true
	case "anywhere":
		return 0, 0, ProtoBoth, true
	}

	proto = ProtoBoth
	portPart := cleaned
	if slash := strings.LastIndex(cleaned, "/"); slash >= 0 {
		portPart = strings.TrimSpace(cleaned[:slash])
		p := strings.ToLower(strings.TrimSpace(cleaned[slash+1:]))
		switch p {
		case ProtoTCP, ProtoUDP:
			proto = p
		default:
			return 0, 0, "", false
		}
	}

	if colon := strings.Index(portPart, ":"); colon >= 0 {
		a, err1 := strconv.Atoi(strings.TrimSpace(portPart[:colon]))
		b, err2 := strconv.Atoi(strings.TrimSpace(portPart[colon+1:]))
		if err1 != nil || err2 != nil || a < 1 || b > 65535 || b < a {
			return 0, 0, "", false
		}
		return a, b, proto, true
	}

	single, err := strconv.Atoi(portPart)
	if err != nil || single < 1 || single > 65535 {
		return 0, 0, "", false
	}
	return single, single, proto, true
}

func parseUFWSourceField(from string) string {
	cleaned := cleanV6Suffix(from)
	if cleaned == "" || strings.EqualFold(cleaned, "anywhere") {
		return ""
	}
	fields := strings.Fields(cleaned)
	if len(fields) == 0 {
		return ""
	}
	token := fields[0]
	if _, ipNet, err := net.ParseCIDR(token); err == nil && ipNet != nil {
		return ipNet.String()
	}
	if ip := net.ParseIP(token); ip != nil {
		return ip.String()
	}
	return ""
}
