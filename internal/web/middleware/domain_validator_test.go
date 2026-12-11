package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func domainStatus(t *testing.T, domain, host string) int {
	t.Helper()
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(DomainValidatorMiddleware(domain))
	router.GET("/", func(c *gin.Context) { c.Status(http.StatusOK) })
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Host = host
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec.Code
}

func TestDomainValidatorComparesHostNamesCaseInsensitively(t *testing.T) {
	tests := []struct {
		name, domain, host string
		want               int
	}{
		{"capitals in saved domain", "Panel.Example.com", "panel.example.com", http.StatusOK},
		{"space in saved domain", "panel.example.com ", "panel.example.com:2053", http.StatusOK},
		{"capitals in Host header", "panel.example.com", "PANEL.example.com", http.StatusOK},
		{"trailing dot in Host header", "panel.example.com", "panel.example.com.:443", http.StatusOK},
		{"bracketed IPv6 host", "2001:db8::1", "[2001:db8::1]:2053", http.StatusOK},
		{"other host", "panel.example.com", "evil.example.com", http.StatusForbidden},
		{"domain as a prefix", "panel.example.com", "panel.example.com.evil.net", http.StatusForbidden},
		{"empty host", "panel.example.com", "", http.StatusForbidden},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := domainStatus(t, tc.domain, tc.host); got != tc.want {
				t.Errorf("domain %q, host %q: status %d, want %d", tc.domain, tc.host, got, tc.want)
			}
		})
	}
}

func TestDomainValidatorWithAgentAllow(t *testing.T) {
	gin.SetMode(gin.TestMode)
	extra := []string{"agent.iwbb.cc", "cdn.iwbb.cc", "203.0.113.10"}
	router := gin.New()
	router.Use(DomainValidatorWithAgentAllow(
		"xmb.iwbb.cc",
		[]string{"/panel/xmb-agent/ws", "/xmb-agent/ws"},
		func() []string { return extra },
	))
	router.GET("/", func(c *gin.Context) { c.Status(http.StatusOK) })
	router.GET("/panel/xmb-agent/ws", func(c *gin.Context) { c.Status(http.StatusOK) })
	router.GET("/xmb-agent/ws", func(c *gin.Context) { c.Status(http.StatusOK) })

	tests := []struct {
		name string
		path string
		host string
		want int
	}{
		{"webDomain on root", "/", "xmb.iwbb.cc:20223", http.StatusOK},
		{"agentDirectHost on root rejected", "/", "agent.iwbb.cc:20223", http.StatusForbidden},
		{"agentDirectHost on basePath agent ws allowed", "/panel/xmb-agent/ws", "agent.iwbb.cc:20223", http.StatusOK},
		{"agentDirectHost on root agent ws allowed", "/xmb-agent/ws", "AGENT.IWBB.CC:20223", http.StatusOK},
		{"publicBaseURL host on agent ws allowed", "/xmb-agent/ws", "cdn.iwbb.cc", http.StatusOK},
		{"ip agentDirectHost on agent ws allowed", "/xmb-agent/ws", "203.0.113.10:20223", http.StatusOK},
		{"unknown host on agent ws rejected", "/xmb-agent/ws", "evil.example.com:20223", http.StatusForbidden},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			req.Host = tc.host
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Errorf("path %q host %q: status %d, want %d", tc.path, tc.host, rec.Code, tc.want)
			}
		})
	}
}
