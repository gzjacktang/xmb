package nftfw

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	DefaultRollbackSecs = 60
	MinRollbackSecs     = 10
	MaxRollbackSecs     = 300
	cmdExecTimeout      = 15 * time.Second
)

type CommandRunner func(ctx context.Context, name string, args ...string) (string, error)

type LookPathFunc func(file string) (string, error)

type ApplyRequest struct {
	Ruleset      string `json:"ruleset"`
	Hash         string `json:"hash"`
	Enabled      bool   `json:"enabled"`
	RollbackSecs int    `json:"rollbackSecs,omitempty"`
	DisableUFW   bool   `json:"disableUfw,omitempty"`
}

type ApplyResult struct {
	OK               bool   `json:"ok" example:"true"`
	PreviousHash     string `json:"previousHash" example:""`
	AppliedHash      string `json:"appliedHash" example:"e3b0c442"`
	RollbackDeadline int64  `json:"rollbackDeadline" example:"1700000060000"`
}

type ConfirmResult struct {
	OK          bool   `json:"ok" example:"true"`
	AppliedHash string `json:"appliedHash" example:"e3b0c442"`
}

type RollbackResult struct {
	OK           bool   `json:"ok" example:"true"`
	RestoredHash string `json:"restoredHash" example:""`
}

type StatusSnapshot struct {
	Backend          string          `json:"backend" example:"nftables"`
	NftInstalled     bool            `json:"nftInstalled" example:"true"`
	UfwActive        bool            `json:"ufwActive" example:"false"`
	UfwRules         []UFWParsedRule `json:"ufwRules"`
	Ruleset          string          `json:"ruleset"`
	Hash             string          `json:"hash"`
	DetectedSSHPort  int             `json:"detectedSshPort,omitempty" example:"22"`
	Pending          bool            `json:"pending" example:"false"`
	PendingHash      string          `json:"pendingHash,omitempty"`
	RollbackDeadline int64           `json:"rollbackDeadline,omitempty"`
}

type Manager struct {
	dir        string
	confPath   string
	prevPath   string
	backupPath string

	run      CommandRunner
	lookPath LookPathFunc
	hermetic bool
	onChange func(confirmedEnabled bool, confirmedHash string)

	mu               sync.Mutex
	rollbackTimer    *time.Timer
	pending          bool
	pendingHash      string
	pendingEnabled   bool
	previousEnabled  bool
	rollbackDeadline time.Time
	generation       uint64
	cachedSSHPort    int
	cachedSSHAt      time.Time
}

func NewManager(dir string, onChange func(confirmedEnabled bool, confirmedHash string)) *Manager {
	return &Manager{
		dir:        dir,
		confPath:   filepath.Join(dir, "nft.conf"),
		prevPath:   filepath.Join(dir, "nft.prev.conf"),
		backupPath: filepath.Join(dir, "ufw.backup.txt"),
		run:        defaultCommandRunner,
		lookPath:   exec.LookPath,
		onChange:   onChange,
	}
}

func (m *Manager) SetHooksForTest(run CommandRunner, look LookPathFunc) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.hermetic = true
	m.cachedSSHPort = 0
	if run != nil {
		m.run = run
	}
	if look != nil {
		m.lookPath = look
	}
}

func (m *Manager) Stop() {
	m.mu.Lock()
	if m.rollbackTimer != nil {
		m.rollbackTimer.Stop()
		m.rollbackTimer = nil
	}
	m.mu.Unlock()
}

func (m *Manager) RestoreConfirmed(currentlyEnabled bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !currentlyEnabled {
		return nil
	}
	raw, err := os.ReadFile(m.confPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	if strings.TrimSpace(string(raw)) == "" {
		return nil
	}
	return m.applyNftFileLocked(m.confPath)
}

func (m *Manager) Status() StatusSnapshot {
	m.mu.Lock()
	pending := m.pending
	pendingHash := m.pendingHash
	var deadlineMs int64
	if pending && !m.rollbackDeadline.IsZero() {
		deadlineMs = m.rollbackDeadline.UnixMilli()
	}
	confPath := m.confPath
	look := m.lookPath
	runner := m.run
	hermetic := m.hermetic
	m.mu.Unlock()

	var ruleset string
	if raw, err := os.ReadFile(confPath); err == nil {
		ruleset = string(raw)
	}
	hash := HashRuleset(ruleset)

	_, nftErr := look("nft")
	nftInstalled := nftErr == nil

	ufwActive := false
	ufwRules := []UFWParsedRule{}
	if _, ufwErr := look("ufw"); ufwErr == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		out, runErr := runner(ctx, "ufw", "status", "numbered")
		cancel()
		if runErr == nil {
			ufwActive, ufwRules = ParseUFWNumberedStatus(out)
		}
	}

	backend := "none"
	if ufwActive {
		backend = "ufw-active"
	} else if nftInstalled {
		backend = "nftables"
	}

	return StatusSnapshot{
		Backend:          backend,
		NftInstalled:     nftInstalled,
		UfwActive:        ufwActive,
		UfwRules:         ufwRules,
		Ruleset:          ruleset,
		Hash:             hash,
		DetectedSSHPort:  m.detectSSHPortFresh(runner, look, hermetic),
		Pending:          pending,
		PendingHash:      pendingHash,
		RollbackDeadline: deadlineMs,
	}
}

func (m *Manager) detectSSHPortFresh(runner CommandRunner, look LookPathFunc, hermetic bool) int {
	p := detectSSHPort(runner, look, hermetic)
	m.mu.Lock()
	m.cachedSSHPort = p
	m.cachedSSHAt = time.Now()
	m.mu.Unlock()
	return p
}

func (m *Manager) DetectSSHPortCached() int {
	m.mu.Lock()
	cached := m.cachedSSHPort
	cachedAt := m.cachedSSHAt
	runner := m.run
	look := m.lookPath
	hermetic := m.hermetic
	m.mu.Unlock()
	if cached > 0 && time.Since(cachedAt) < 60*time.Second {
		return cached
	}
	return m.detectSSHPortFresh(runner, look, hermetic)
}

func (m *Manager) CurrentBackendHashAndSSH() (backend string, hash string, sshPort int) {
	m.mu.Lock()
	confPath := m.confPath
	look := m.lookPath
	runner := m.run
	m.mu.Unlock()

	var ruleset string
	if raw, err := os.ReadFile(confPath); err == nil {
		ruleset = string(raw)
	}
	hash = HashRuleset(ruleset)

	_, nftErr := look("nft")
	ufwActive := false
	if _, ufwErr := look("ufw"); ufwErr == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		out, runErr := runner(ctx, "ufw", "status", "numbered")
		cancel()
		if runErr == nil {
			ufwActive, _ = ParseUFWNumberedStatus(out)
		}
	}
	backend = "none"
	if ufwActive {
		backend = "ufw-active"
	} else if nftErr == nil {
		backend = "nftables"
	}
	return backend, hash, m.DetectSSHPortCached()
}

func (m *Manager) CurrentBackendAndHash() (backend string, hash string) {
	b, h, _ := m.CurrentBackendHashAndSSH()
	return b, h
}

func (m *Manager) Apply(req ApplyRequest, wasEnabled bool) (*ApplyResult, error) {
	ruleset := req.Ruleset
	if strings.TrimSpace(ruleset) == "" {
		return nil, errors.New("empty nftables ruleset")
	}
	computedHash := HashRuleset(ruleset)
	if req.Hash != "" && !strings.EqualFold(req.Hash, computedHash) {
		return nil, fmt.Errorf("ruleset hash mismatch: expected %s, got %s", req.Hash, computedHash)
	}

	rollbackSecs := req.RollbackSecs
	if rollbackSecs <= 0 {
		rollbackSecs = DefaultRollbackSecs
	}
	rollbackSecs = min(max(rollbackSecs, MinRollbackSecs), MaxRollbackSecs)

	m.mu.Lock()
	defer m.mu.Unlock()

	if _, err := m.lookPath("nft"); err != nil {
		return nil, errors.New("当前节点未安装 nftables (nft 命令不存在)")
	}

	if req.DisableUFW {
		if _, err := m.lookPath("ufw"); err == nil {
			ctx, cancel := context.WithTimeout(context.Background(), cmdExecTimeout)
			ufwOut, _ := m.run(ctx, "ufw", "status", "numbered")
			cancel()
			if strings.TrimSpace(ufwOut) != "" {
				_ = writeAtomicFile(m.backupPath, []byte(ufwOut), 0o600)
			}
			dCtx, dCancel := context.WithTimeout(context.Background(), cmdExecTimeout)
			disableOut, disableErr := m.run(dCtx, "ufw", "--force", "disable")
			dCancel()
			if disableErr != nil {
				return nil, fmt.Errorf("停用 UFW 失败: %w (%s)", disableErr, strings.TrimSpace(disableOut))
			}
		}
	} else if req.Enabled {
		if _, err := m.lookPath("ufw"); err == nil {
			ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
			out, runErr := m.run(ctx, "ufw", "status")
			cancel()
			if runErr == nil && strings.Contains(strings.ToLower(out), "status: active") {
				return nil, errors.New("检测到 UFW 仍处于启用状态，请先执行 UFW 接管导入")
			}
		}
	}

	if err := os.MkdirAll(m.dir, 0o700); err != nil {
		return nil, err
	}

	prevRuleset := FlushOnlyRuleset()
	if !m.pending {
		if existing, err := os.ReadFile(m.confPath); err == nil && strings.TrimSpace(string(existing)) != "" {
			prevRuleset = string(existing)
		}
		if req.DisableUFW {
			prevRuleset = FlushOnlyRuleset()
		}
		if err := writeAtomicFile(m.prevPath, []byte(prevRuleset), 0o600); err != nil {
			return nil, err
		}
		m.previousEnabled = wasEnabled
	} else {
		if prevBytes, err := os.ReadFile(m.prevPath); err == nil && strings.TrimSpace(string(prevBytes)) != "" {
			prevRuleset = string(prevBytes)
		}
	}
	prevHash := HashRuleset(prevRuleset)

	stagedPath := filepath.Join(m.dir, ".nft.staged.conf")
	if err := writeAtomicFile(stagedPath, []byte(ruleset), 0o600); err != nil {
		return nil, err
	}
	defer os.Remove(stagedPath)

	if err := m.checkNftFileLocked(stagedPath); err != nil {
		return nil, err
	}

	if err := writeAtomicFile(m.confPath, []byte(ruleset), 0o600); err != nil {
		return nil, err
	}
	if err := m.applyNftFileLocked(m.confPath); err != nil {
		_ = writeAtomicFile(m.confPath, []byte(prevRuleset), 0o600)
		_ = m.applyNftFileLocked(m.confPath)
		return nil, err
	}

	if m.rollbackTimer != nil {
		m.rollbackTimer.Stop()
		m.rollbackTimer = nil
	}

	if !req.Enabled {
		m.pending = false
		m.pendingHash = ""
		m.pendingEnabled = false
		m.rollbackDeadline = time.Time{}
		if m.onChange != nil {
			m.onChange(false, computedHash)
		}
		return &ApplyResult{
			OK:               true,
			PreviousHash:     prevHash,
			AppliedHash:      computedHash,
			RollbackDeadline: 0,
		}, nil
	}

	m.generation++
	gen := m.generation
	dur := time.Duration(rollbackSecs) * time.Second
	deadline := time.Now().Add(dur)
	m.pending = true
	m.pendingHash = computedHash
	m.pendingEnabled = req.Enabled
	m.rollbackDeadline = deadline
	m.rollbackTimer = time.AfterFunc(dur, func() {
		m.rollbackOnTimeout(gen)
	})

	return &ApplyResult{
		OK:               true,
		PreviousHash:     prevHash,
		AppliedHash:      computedHash,
		RollbackDeadline: deadline.UnixMilli(),
	}, nil
}

func (m *Manager) Confirm(expectedHash string) (*ConfirmResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	var currentHash string
	if raw, err := os.ReadFile(m.confPath); err == nil {
		currentHash = HashRuleset(string(raw))
	}
	if !m.pending {
		if expectedHash == "" || strings.EqualFold(expectedHash, currentHash) {
			return &ConfirmResult{OK: true, AppliedHash: currentHash}, nil
		}
		return nil, errors.New("当前没有待确认的防火墙变更，可能已超时自动回滚")
	}
	if expectedHash != "" && !strings.EqualFold(expectedHash, m.pendingHash) {
		return nil, fmt.Errorf("待确认规则哈希不匹配: 当前为 %s", m.pendingHash)
	}

	if m.rollbackTimer != nil {
		m.rollbackTimer.Stop()
		m.rollbackTimer = nil
	}
	confirmedHash := m.pendingHash
	confirmedEnabled := m.pendingEnabled
	m.pending = false
	m.pendingHash = ""
	m.rollbackDeadline = time.Time{}

	if m.onChange != nil {
		m.onChange(confirmedEnabled, confirmedHash)
	}
	return &ConfirmResult{
		OK:          true,
		AppliedHash: confirmedHash,
	}, nil
}

func (m *Manager) RollbackNow() (*RollbackResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	restoredHash, err := m.performRollbackLocked()
	if err != nil {
		return nil, err
	}
	return &RollbackResult{
		OK:           true,
		RestoredHash: restoredHash,
	}, nil
}

func (m *Manager) rollbackOnTimeout(gen uint64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.pending || m.generation != gen {
		return
	}
	_, _ = m.performRollbackLocked()
}

func (m *Manager) performRollbackLocked() (string, error) {
	if m.rollbackTimer != nil {
		m.rollbackTimer.Stop()
		m.rollbackTimer = nil
	}
	prevRuleset := FlushOnlyRuleset()
	if raw, err := os.ReadFile(m.prevPath); err == nil && strings.TrimSpace(string(raw)) != "" {
		prevRuleset = string(raw)
	}
	restoredHash := HashRuleset(prevRuleset)
	prevEnabled := m.previousEnabled

	m.pending = false
	m.pendingHash = ""
	m.rollbackDeadline = time.Time{}

	if err := writeAtomicFile(m.confPath, []byte(prevRuleset), 0o600); err != nil {
		return "", err
	}
	if err := m.applyNftFileLocked(m.confPath); err != nil {
		return "", err
	}
	if m.onChange != nil {
		m.onChange(prevEnabled, restoredHash)
	}
	return restoredHash, nil
}

func (m *Manager) checkNftFileLocked(path string) error {
	ctx, cancel := context.WithTimeout(context.Background(), cmdExecTimeout)
	defer cancel()
	out, err := m.run(ctx, "nft", "-c", "-f", path)
	if err != nil {
		return fmt.Errorf("nft 规则语法预检失败: %w (%s)", err, strings.TrimSpace(out))
	}
	return nil
}

func (m *Manager) applyNftFileLocked(path string) error {
	ctx, cancel := context.WithTimeout(context.Background(), cmdExecTimeout)
	defer cancel()
	out, err := m.run(ctx, "nft", "-f", path)
	if err != nil {
		return fmt.Errorf("应用 nftables 规则集失败: %w (%s)", err, strings.TrimSpace(out))
	}
	return nil
}

func defaultCommandRunner(ctx context.Context, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func writeAtomicFile(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, "."+filepath.Base(path)+".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	if err := tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}
