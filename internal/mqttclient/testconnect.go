package mqttclient

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/eclipse/paho.golang/autopaho"
	mqtt311 "github.com/eclipse/paho.mqtt.golang"
)

// BuildTLSConfig builds a TLS configuration from optional CA and client certificate file paths.
func BuildTLSConfig(caCertPath, clientCertPath, clientKeyPath string) (*tls.Config, error) {
	cfg := &tls.Config{
		MinVersion: tls.VersionTLS12,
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
