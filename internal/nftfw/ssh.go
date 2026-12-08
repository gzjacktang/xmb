package nftfw

import (
	"context"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

func DetectSSHPort(run CommandRunner, look LookPathFunc) int {
	return detectSSHPort(run, look, false)
}

func detectSSHPort(run CommandRunner, look LookPathFunc, hermetic bool) int {
	if look != nil && run != nil {
		if _, err := look("ss"); err == nil {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			out, runErr := run(ctx, "ss", "-H", "-tlnp")
			cancel()
			if runErr == nil {
				if p := ParseSSListeningSSHPort(out); p > 0 {
					return p
				}
			}
		}
	}

	if !hermetic {
		if p := detectSSHPortFromSystemdSocketFiles(); p > 0 {
			return p
		}

		if p := detectSSHPortFromConfigFile("/etc/ssh/sshd_config"); p > 0 {
			return p
		}
	}

	if run != nil {
		sshdBin := ""
		if !hermetic {
			if _, err := os.Stat("/usr/sbin/sshd"); err == nil {
				sshdBin = "/usr/sbin/sshd"
			}
		}
		if sshdBin == "" && look != nil {
			if found, lookErr := look("sshd"); lookErr == nil {
				sshdBin = found
			}
		}
		if sshdBin != "" {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			out, runErr := run(ctx, sshdBin, "-T")
			cancel()
			if runErr == nil {
				if p := ParseSSHDEffectivePort(out); p > 0 {
					return p
				}
			}
		}
	}

	return 22
}

func ParseSSListeningSSHPort(ssOut string) int {
	for line := range strings.SplitSeq(ssOut, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || !strings.Contains(trimmed, `"sshd"`) {
			continue
		}
		fields := strings.Fields(trimmed)
		if len(fields) < 4 {
			continue
		}
		localAddr := fields[3]
		if strings.EqualFold(fields[0], "LISTEN") {
			localAddr = fields[3]
		} else if len(fields) >= 5 && strings.EqualFold(fields[1], "LISTEN") {
			localAddr = fields[4]
		}
		if p := parseTrailingPort(localAddr); p > 0 {
			return p
		}
	}
	return 0
}

func ParseSSHDEffectivePort(sshdOut string) int {
	for line := range strings.SplitSeq(sshdOut, "\n") {
		fields := strings.Fields(strings.TrimSpace(line))
		if len(fields) >= 2 && strings.EqualFold(fields[0], "port") {
			if p, err := strconv.Atoi(fields[1]); err == nil && p >= 1 && p <= 65535 {
				return p
			}
		}
	}
	return 0
}

func detectSSHPortFromConfigFile(mainPath string) int {
	raw, err := os.ReadFile(mainPath)
	if err != nil {
		return 0
	}
	baseDir := filepath.Dir(mainPath)
	visited := map[string]bool{filepath.Clean(mainPath): true}
	return ParseSSHDConfigContent(string(raw), func(pattern string) []string {
		globPat := pattern
		if !filepath.IsAbs(globPat) {
			globPat = filepath.Join(baseDir, globPat)
		}
		matches, globErr := filepath.Glob(globPat)
		if globErr != nil || len(matches) == 0 {
			return nil
		}
		sort.Strings(matches)
		contents := make([]string, 0, len(matches))
		for _, m := range matches {
			clean := filepath.Clean(m)
			if visited[clean] {
				continue
			}
			visited[clean] = true
			if b, readErr := os.ReadFile(clean); readErr == nil {
				contents = append(contents, string(b))
			}
		}
		return contents
	})
}

func ParseSSHDConfigContent(content string, includeResolver func(pattern string) []string) int {
	inMatchBlock := false
	for line := range strings.SplitSeq(content, "\n") {
		cleaned := stripConfigComment(line)
		fields := strings.Fields(cleaned)
		if len(fields) < 2 {
			continue
		}
		key := strings.ToLower(fields[0])
		if key == "match" {
			inMatchBlock = true
			continue
		}
		if inMatchBlock {
			continue
		}
		if key == "include" && includeResolver != nil {
			for _, pat := range fields[1:] {
				for _, incContent := range includeResolver(pat) {
					if p := ParseSSHDConfigContent(incContent, nil); p > 0 {
						return p
					}
				}
			}
			continue
		}
		if key == "port" {
			if p, err := strconv.Atoi(fields[1]); err == nil && p >= 1 && p <= 65535 {
				return p
			}
		}
	}
	return 0
}

func detectSSHPortFromSystemdSocketFiles() int {
	unitCandidates := []string{
		"/lib/systemd/system/ssh.socket",
		"/usr/lib/systemd/system/ssh.socket",
		"/etc/systemd/system/ssh.socket",
	}
	var combined strings.Builder
	hasCustom := false

	if _, err := os.Stat("/etc/systemd/system/ssh.socket"); err == nil {
		hasCustom = true
	}
	dropIns, _ := filepath.Glob("/etc/systemd/system/ssh.socket.d/*.conf")
	if len(dropIns) > 0 {
		hasCustom = true
	}
	if !hasCustom {
		return 0
	}

	for _, u := range unitCandidates {
		if b, err := os.ReadFile(u); err == nil {
			combined.Write(b)
			combined.WriteByte('\n')
		}
	}
	sort.Strings(dropIns)
	for _, d := range dropIns {
		if b, err := os.ReadFile(d); err == nil {
			combined.Write(b)
			combined.WriteByte('\n')
		}
	}
	return ParseSystemdSocketListenPort(combined.String())
}

func ParseSystemdSocketListenPort(content string) int {
	port := 0
	for line := range strings.SplitSeq(content, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, ";") {
			continue
		}
		k, v, ok := strings.Cut(trimmed, "=")
		if !ok || !strings.EqualFold(strings.TrimSpace(k), "ListenStream") {
			continue
		}
		val := strings.TrimSpace(v)
		if val == "" {
			port = 0
			continue
		}
		if p, err := strconv.Atoi(val); err == nil && p >= 1 && p <= 65535 {
			port = p
			continue
		}
		if p := parseTrailingPort(val); p > 0 {
			port = p
		}
	}
	return port
}

func stripConfigComment(line string) string {
	trimmed := strings.TrimSpace(line)
	if strings.HasPrefix(trimmed, "#") {
		return ""
	}
	if idx := strings.IndexByte(trimmed, '#'); idx >= 0 {
		return strings.TrimSpace(trimmed[:idx])
	}
	return trimmed
}

func parseTrailingPort(addr string) int {
	trimmed := strings.TrimSpace(addr)
	if trimmed == "" {
		return 0
	}
	if idx := strings.LastIndexByte(trimmed, ':'); idx >= 0 && idx < len(trimmed)-1 {
		portPart := trimmed[idx+1:]
		if p, err := strconv.Atoi(portPart); err == nil && p >= 1 && p <= 65535 {
			return p
		}
	}
	return 0
}
