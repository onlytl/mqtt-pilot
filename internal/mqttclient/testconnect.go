package mqttclient

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"math"
	"net"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/eclipse/paho.golang/autopaho"
	mqtt311 "github.com/eclipse/paho.mqtt.golang"
)

// CertInspectResult describes parsed X.509 certificate metadata, validity window, and broker hostname check.
type CertInspectResult struct {
	Path            string   `json:"path"`
	Exists          bool     `json:"exists"`
	Kind            string   `json:"kind"` // "certificate" | "private_key" | "empty" | "invalid"
	Subject         string   `json:"subject,omitempty"`
	Issuer          string   `json:"issuer,omitempty"`
	SerialNumber    string   `json:"serialNumber,omitempty"`
	DNSNames        []string `json:"dnsNames,omitempty"`
	IPAddresses     []string `json:"ipAddresses,omitempty"`
	NotBefore       string   `json:"notBefore,omitempty"`
	NotAfter        string   `json:"notAfter,omitempty"`
	NotBeforeMs     int64    `json:"notBeforeMs,omitempty"`
	NotAfterMs      int64    `json:"notAfterMs,omitempty"`
	DaysRemaining   int      `json:"daysRemaining,omitempty"`
	IsExpired       bool     `json:"isExpired,omitempty"`
	IsNotYetValid   bool     `json:"isNotYetValid,omitempty"`
	SelfSigned      bool     `json:"selfSigned,omitempty"`
	HostnameChecked string   `json:"hostnameChecked,omitempty"`
	HostnameMatch   *bool    `json:"hostnameMatch,omitempty"`
	Error           string   `json:"error,omitempty"`
}

// InspectCertificateFile reads a local PEM certificate or private key file and extracts X.509 diagnostics.
func InspectCertificateFile(filePath, brokerHost string) (CertInspectResult, error) {
	cleaned := strings.TrimSpace(filePath)
	if cleaned == "" {
		return CertInspectResult{Kind: "empty"}, nil
	}
	res := CertInspectResult{Path: cleaned}

	info, err := os.Stat(cleaned)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			res.Kind = "invalid"
			res.Error = "文件不存在"
			return res, nil
		}
		res.Kind = "invalid"
		res.Error = err.Error()
		return res, nil
	}
	if info.IsDir() {
		res.Kind = "invalid"
		res.Error = "所选路径是目录而非证书文件"
		return res, nil
	}
	res.Exists = true

	raw, err := os.ReadFile(cleaned)
	if err != nil {
		res.Kind = "invalid"
		res.Error = err.Error()
		return res, nil
	}

	var firstCert *x509.Certificate
	var sawPrivateKey bool
	rest := raw
	for len(rest) > 0 {
		var block *pem.Block
		block, rest = pem.Decode(rest)
		if block == nil {
			break
		}
		if block.Type == "CERTIFICATE" {
			cert, parseErr := x509.ParseCertificate(block.Bytes)
			if parseErr != nil {
				res.Kind = "invalid"
				res.Error = parseErr.Error()
				return res, nil
			}
			firstCert = cert
			break
		}
		if strings.Contains(block.Type, "PRIVATE KEY") {
			sawPrivateKey = true
		}
	}

	if firstCert == nil {
		if sawPrivateKey {
			res.Kind = "private_key"
			return res, nil
		}
		res.Kind = "invalid"
		res.Error = "未在文件中识别到有效的 PEM 证书或私钥块"
		return res, nil
	}

	now := time.Now()
	res.Kind = "certificate"
	res.Subject = firstCert.Subject.String()
	res.Issuer = firstCert.Issuer.String()
	if firstCert.SerialNumber != nil {
		res.SerialNumber = firstCert.SerialNumber.Text(16)
	}
	res.DNSNames = append([]string(nil), firstCert.DNSNames...)
	for _, ip := range firstCert.IPAddresses {
		res.IPAddresses = append(res.IPAddresses, ip.String())
	}
	res.NotBefore = firstCert.NotBefore.UTC().Format(time.RFC3339)
	res.NotAfter = firstCert.NotAfter.UTC().Format(time.RFC3339)
	res.NotBeforeMs = firstCert.NotBefore.UnixMilli()
	res.NotAfterMs = firstCert.NotAfter.UnixMilli()
	res.DaysRemaining = int(math.Floor(time.Until(firstCert.NotAfter).Hours() / 24))
	res.IsExpired = now.After(firstCert.NotAfter)
	res.IsNotYetValid = now.Before(firstCert.NotBefore)
	res.SelfSigned = firstCert.Issuer.String() == firstCert.Subject.String()

	if host := extractBrokerHostname(brokerHost); host != "" {
		res.HostnameChecked = host
		matched := firstCert.VerifyHostname(host) == nil
		res.HostnameMatch = &matched
	}

	return res, nil
}

func extractBrokerHostname(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	candidate := trimmed
	if !strings.Contains(candidate, "://") {
		candidate = "mqtt://" + candidate
	}
	if parsed, err := url.Parse(candidate); err == nil && parsed.Hostname() != "" {
		return parsed.Hostname()
	}
	if host, _, err := net.SplitHostPort(trimmed); err == nil && host != "" {
		return host
	}
	return trimmed
}

// BuildTLSConfig builds a strict TLS configuration from optional CA and client certificate file paths.
func BuildTLSConfig(caCertPath, clientCertPath, clientKeyPath string) (*tls.Config, error) {
	return BuildTLSConfigWithOptions(caCertPath, clientCertPath, clientKeyPath, false)
}

// BuildTLSConfigWithOptions builds a TLS configuration with optional CA/client certificates and dev skip-verify override.
func BuildTLSConfigWithOptions(caCertPath, clientCertPath, clientKeyPath string, insecureSkipVerify bool) (*tls.Config, error) {
	cfg := &tls.Config{
		MinVersion:         tls.VersionTLS12,
		InsecureSkipVerify: insecureSkipVerify,
	}

	if caCertPath != "" {
		pemBytes, err := os.ReadFile(caCertPath)
		if err != nil {
			return nil, fmt.Errorf("读取 CA 证书失败: %w", err)
		}
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM(pemBytes) {
			return nil, errors.New("CA 证书文件不是有效的 PEM 格式")
		}
		cfg.RootCAs = pool
	}

	if clientCertPath != "" || clientKeyPath != "" {
		if clientCertPath == "" || clientKeyPath == "" {
			return nil, errors.New("使用客户端证书认证时，请同时填写客户端证书与私钥路径")
		}
		cert, err := tls.LoadX509KeyPair(clientCertPath, clientKeyPath)
		if err != nil {
			return nil, fmt.Errorf("加载客户端证书或私钥失败: %w", err)
		}
		cfg.Certificates = []tls.Certificate{cert}
	}

	return cfg, nil
}

// TestConnect establishes a transient MQTT connection to verify reachability, TLS, and credentials.
func TestConnect(ctx context.Context, protocolVersion string, opts Options) error {
	timeout := opts.effectiveConnectTimeout()
	testCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	// Disable background auto-reconnect loops during one-shot connectivity tests.
	opts.AutoReconnect = false

	switch protocolVersion {
	case "5.0":
		return testConnectMQTT5(testCtx, opts)
	case "3.1.1":
		return testConnectMQTT311(testCtx, opts)
	default:
		return errors.New("请选择 MQTT 5.0 或 3.1.1")
	}
}

func testConnectMQTT5(ctx context.Context, opts Options) error {
	cfg, err := opts.MQTT5()
	if err != nil {
		return err
	}

	errCh := make(chan error, 1)
	cfg.OnConnectError = func(connectErr error) {
		select {
		case errCh <- connectErr:
		default:
		}
	}
	cfg.OnConnectionDown = func() bool {
		return false
	}

	cm, err := autopaho.NewConnection(ctx, cfg)
	if err != nil {
		return fmt.Errorf("连接 Broker 失败: %w", err)
	}
	defer func() {
		discCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = cm.Disconnect(discCtx)
		cancel()
	}()

	awaitDone := make(chan error, 1)
	go func() {
		awaitDone <- cm.AwaitConnection(ctx)
	}()

	select {
	case err := <-errCh:
		return fmt.Errorf("连接 Broker 失败: %w", err)
	case err := <-awaitDone:
		if err != nil {
			return fmt.Errorf("连接 Broker 失败: %w", err)
		}
		return nil
	case <-ctx.Done():
		return fmt.Errorf("连接超时: %w", ctx.Err())
	}
}

func testConnectMQTT311(ctx context.Context, opts Options) error {
	clientOpts, err := opts.MQTT311()
	if err != nil {
		return err
	}

	client := mqtt311.NewClient(clientOpts)
	token := client.Connect()

	select {
	case <-token.Done():
		if err := token.Error(); err != nil {
			return fmt.Errorf("连接 Broker 失败: %w", err)
		}
		client.Disconnect(100)
		return nil
	case <-ctx.Done():
		client.Disconnect(50)
		return fmt.Errorf("连接超时: %w", ctx.Err())
	}
}
