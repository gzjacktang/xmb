package main

import (
	"archive/zip"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/agentproto"
	"github.com/mhsanaei/3x-ui/v3/internal/util/json_util"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

func TestExtractSHA256FromDgst(t *testing.T) {
	validHex := strings.Repeat("ab", 32)
	dgst := "MD5= 112233\nSHA1= 445566\nSHA2-256= " + strings.ToUpper(validHex) + "\nSHA2-512= 778899\n"

	got, err := extractSHA256FromDgst([]byte(dgst))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != validHex {
		t.Fatalf("expected %s, got %s", validHex, got)
	}

	if _, err := extractSHA256FromDgst([]byte("MD5= 112233\n")); err == nil {
		t.Fatalf("expected error when SHA2-256 is missing")
	}
	if _, err := extractSHA256FromDgst([]byte("SHA2-256= tooshort\n")); err == nil {
		t.Fatalf("expected error when SHA2-256 length is invalid")
	}
}

func TestStageXrayBinaryFromZip(t *testing.T) {
	tmpDir := t.TempDir()
	zipPath := filepath.Join(tmpDir, "xray.zip")
	zf, err := os.Create(zipPath)
	if err != nil {
		t.Fatalf("create zip: %v", err)
	}
	zw := zip.NewWriter(zf)
	entryName := "xray"
	if runtime.GOOS == "windows" {
		entryName = "xray.exe"
	}
	w, err := zw.Create(entryName)
	if err != nil {
		t.Fatalf("create zip entry: %v", err)
	}
	payload := []byte("#!/bin/sh\necho xray-mock\n")
	if _, err := w.Write(payload); err != nil {
		t.Fatalf("write zip entry: %v", err)
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close zip writer: %v", err)
	}
	if err := zf.Close(); err != nil {
		t.Fatalf("close zip file: %v", err)
	}

	targetBin := filepath.Join(tmpDir, "bin", entryName)
	staged, err := stageXrayBinaryFromZip(zipPath, targetBin)
	if err != nil {
		t.Fatalf("stage binary: %v", err)
	}
	defer os.Remove(staged)

	if filepath.Dir(staged) != filepath.Dir(targetBin) {
		t.Fatalf("expected staged binary next to target (%s), got %s", filepath.Dir(targetBin), filepath.Dir(staged))
	}
	readBack, err := os.ReadFile(staged)
	if err != nil {
		t.Fatalf("read staged binary: %v", err)
	}
	if string(readBack) != string(payload) {
		t.Fatalf("staged content mismatch: %q", string(readBack))
	}
}

func TestCollectKickTargetsLocked(t *testing.T) {
	cfg := &xray.Config{
		InboundConfigs: []xray.InboundConfig{
			{
				Tag:      "api",
				Port:     10085,
				Protocol: "dokodemo-door",
			},
			{
				Tag:      "n2-vless-443",
				Port:     443,
				Protocol: "vless",
				Settings: json_util.RawMessage(`{"clients":[{"email":"alice@test","id":"uuid-1","flow":"xtls-rprx-vision"},{"email":"bob@test","id":"uuid-2"}]}`),
			},
			{
				Tag:      "n2-ss-8388",
				Port:     8388,
				Protocol: "shadowsocks",
				Settings: json_util.RawMessage(`{"method":"2022-blake3-aes-128-gcm","clients":[{"email":"alice@test","password":"pw1"}]}`),
			},
		},
	}

	targets := collectKickTargetsLocked(cfg, map[string]struct{}{"alice@test": {}})
	if len(targets) != 2 {
		t.Fatalf("expected 2 kick targets for alice@test, got %d", len(targets))
	}
	if targets[0].tag != "n2-vless-443" || targets[0].port != 443 {
		t.Fatalf("unexpected first target: %+v", targets[0])
	}
	if targets[1].tag != "n2-ss-8388" || targets[1].user["cipher"] != "2022-blake3-aes-128-gcm" {
		t.Fatalf("expected shadowsocks cipher preserved on kick target, got %+v", targets[1])
	}
}

func TestUpgradeXrayRejectsInvalidVersion(t *testing.T) {
	sup := &XraySupervisor{xrayBin: filepath.Join(t.TempDir(), "xray")}
	for _, invalid := range []string{"", "latest", "v26.6.27;rm -rf /", "../v1.0.0"} {
		if _, err := sup.UpgradeXray(agentproto.UpgradeXrayRequest{Version: invalid}); err == nil {
			t.Fatalf("expected invalid version %q to be rejected", invalid)
		}
	}
}
