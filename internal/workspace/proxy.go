package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/egoist/mygo/netproxy"
	"golang.org/x/net/proxy"
)

const (
	proxyModeSystem     = "system"
	proxyModeDirect     = "direct"
	proxyModeCustom     = "custom"
	proxyConfigFileName = "network-proxy.json"
)

// ProxyConfig configures outbound HTTP proxy behavior for updates and cloud sync.
type ProxyConfig struct {
	Mode     string `json:"mode"` // "system" | "direct" | "custom"
	ProxyURL string `json:"proxyUrl"`
	NoProxy  string `json:"noProxy"`
}

// DefaultProxyConfig returns the default system-proxy configuration.
func DefaultProxyConfig() ProxyConfig {
	return ProxyConfig{
		Mode: proxyModeSystem,
	}
}

// NormalizeProxyConfig validates and normalizes a ProxyConfig value.
func NormalizeProxyConfig(cfg ProxyConfig) (ProxyConfig, error) {
	mode := strings.ToLower(strings.TrimSpace(cfg.Mode))
	switch mode {
	case "", proxyModeSystem:
		mode = proxyModeSystem
	case proxyModeDirect, proxyModeCustom:
	default:
		return ProxyConfig{}, fmt.Errorf("不支持的代理模式: %s", cfg.Mode)
	}

	out := ProxyConfig{
		Mode:     mode,
		ProxyURL: strings.TrimSpace(cfg.ProxyURL),
		NoProxy:  strings.TrimSpace(cfg.NoProxy),
	}

	if out.Mode == proxyModeCustom {
		if out.ProxyURL == "" {
			return ProxyConfig{}, errors.New("自定义代理模式必须填写代理地址")
		}
		parsed, err := url.Parse(out.ProxyURL)
		if err != nil || parsed.Host == "" {
			return ProxyConfig{}, errors.New("代理地址格式无效，例如 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080")
		}
		scheme := strings.ToLower(parsed.Scheme)
		if scheme != "http" && scheme != "https" && scheme != "socks5" && scheme != "socks5h" {
			return ProxyConfig{}, fmt.Errorf("不支持的代理协议 %q（仅支持 http / https / socks5 / socks5h）", parsed.Scheme)
		}
	}

	return out, nil
}

func hostMatchesNoProxy(host string, noProxy string) bool {
	trimmed := strings.TrimSpace(noProxy)
	if trimmed == "" {
		return false
	}
	hostname := strings.ToLower(host)
	if h, _, err := net.SplitHostPort(hostname); err == nil && h != "" {
		hostname = h
	}
	hostname = strings.Trim(hostname, "[]")
	if hostname == "" {
		return false
	}

	for _, rawEntry := range strings.Split(trimmed, ",") {
		rule := strings.ToLower(strings.TrimSpace(rawEntry))
		if rule == "" {
			continue
		}
		if rule == "*" {
			return true
		}
		if rHost, _, err := net.SplitHostPort(rule); err == nil && rHost != "" {
			rule = rHost
		}
		if strings.HasPrefix(rule, ".") {
			bare := strings.TrimPrefix(rule, ".")
			if hostname == bare || strings.HasSuffix(hostname, rule) {
				return true
			}
			continue
		}
		if hostname == rule || strings.HasSuffix(hostname, "."+rule) {
			return true
		}
	}
	return false
}

// BuildProxyHTTPClient builds an HTTP client honoring the given ProxyConfig and timeout.
func BuildProxyHTTPClient(cfg ProxyConfig, timeout time.Duration) (*http.Client, error) {
	norm, err := NormalizeProxyConfig(cfg)
	if err != nil {
		return nil, err
	}

	var transport *http.Transport
	switch norm.Mode {
	case proxyModeSystem:
		transport = netproxy.Transport().Clone()
	case proxyModeDirect:
		if dt, ok := http.DefaultTransport.(*http.Transport); ok {
			transport = dt.Clone()
		} else {
			transport = &http.Transport{}
		}
		transport.Proxy = nil
	case proxyModeCustom:
		if dt, ok := http.DefaultTransport.(*http.Transport); ok {
			transport = dt.Clone()
		} else {
			transport = &http.Transport{}
		}
		proxyURL, parseErr := url.Parse(norm.ProxyURL)
		if parseErr != nil {
			return nil, parseErr
		}
		scheme := strings.ToLower(proxyURL.Scheme)
		noProxy := norm.NoProxy

		if scheme == "socks5" || scheme == "socks5h" {
			transport.Proxy = nil
			directDialer := &net.Dialer{Timeout: 30 * time.Second, KeepAlive: 30 * time.Second}
			socksDialer, dialErr := proxy.FromURL(proxyURL, directDialer)
			if dialErr != nil {
				return nil, fmt.Errorf("初始化 SOCKS5 代理失败: %w", dialErr)
			}
			contextDialer, ok := socksDialer.(proxy.ContextDialer)
			transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
				if hostMatchesNoProxy(addr, noProxy) {
					return directDialer.DialContext(ctx, network, addr)
				}
				if ok {
					return contextDialer.DialContext(ctx, network, addr)
				}
				return socksDialer.Dial(network, addr)
			}
		} else {
			transport.Proxy = func(req *http.Request) (*url.URL, error) {
				if req != nil && req.URL != nil && hostMatchesNoProxy(req.URL.Host, noProxy) {
					return nil, nil
				}
				return proxyURL, nil
			}
		}
	}

	return &http.Client{
		Transport: transport,
		Timeout:   timeout,
	}, nil
}

func proxyConfigFilePath(dataDir string) string {
	if strings.TrimSpace(dataDir) == "" {
		return ""
	}
	return filepath.Join(dataDir, proxyConfigFileName)
}

func loadProxyConfig(dataDir string) ProxyConfig {
	p := proxyConfigFilePath(dataDir)
	if p == "" {
		return DefaultProxyConfig()
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return DefaultProxyConfig()
	}
	var cfg ProxyConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return DefaultProxyConfig()
	}
	norm, err := NormalizeProxyConfig(cfg)
	if err != nil {
		return DefaultProxyConfig()
	}
	return norm
}

func saveProxyConfig(dataDir string, cfg ProxyConfig) (ProxyConfig, error) {
	norm, err := NormalizeProxyConfig(cfg)
	if err != nil {
		return ProxyConfig{}, err
	}
	p := proxyConfigFilePath(dataDir)
	if p == "" {
		return norm, nil
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return ProxyConfig{}, fmt.Errorf("create proxy config dir: %w", err)
	}
	raw, err := json.MarshalIndent(norm, "", "  ")
	if err != nil {
		return ProxyConfig{}, fmt.Errorf("encode proxy config: %w", err)
	}
	if err := writeFilePrivateAtomic(p, raw); err != nil {
		return ProxyConfig{}, err
	}
	return norm, nil
}

// ApplyProxyConfig rebuilds HTTP clients with the given proxy config for CloudSync and Updater.
func ApplyProxyConfig(cfg ProxyConfig, cloud *CloudSync, updater *Updater) {
	if cloud != nil {
		if client, err := BuildProxyHTTPClient(cfg, 30*time.Second); err == nil && client != nil {
			cloud.setHTTPClient(client)
		}
	}
	if updater != nil {
		if client, err := BuildProxyHTTPClient(cfg, 15*time.Second); err == nil && client != nil {
			updater.setHTTPClient(client)
		}
	}
}

func writeFilePrivateAtomic(targetPath string, data []byte) error {
	dir := filepath.Dir(targetPath)
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("write temp file: %w", err)
	}
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("chmod temp file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close temp file: %w", err)
	}
	if err := os.Rename(tmpPath, targetPath); err != nil {
		return fmt.Errorf("replace config file: %w", err)
	}
	cleanup = false
	return nil
}
