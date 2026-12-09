package mqttclient

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/eclipse/paho.golang/paho"
)

func TestOptionsUseTheSameBrokerForBothProtocols(t *testing.T) {
	for _, tc := range []struct{ address, want string }{
		{"mqtt://localhost", "tcp://localhost:1883"},
		{"mqtts://[::1]", "tls://[::1]:8883"},
		{"wss://localhost:9443/mqtt", "wss://localhost:9443/mqtt"},
	} {
		t.Run(tc.address, func(t *testing.T) {
			options := Options{BrokerURL: tc.address, ClientID: "test-client"}
			v5, err := options.MQTT5()
			if err != nil {
				t.Fatal(err)
			}
			v311, err := options.MQTT311()
			if err != nil {
				t.Fatal(err)
			}
			if got := v5.ServerUrls[0].String(); got != tc.want {
				t.Errorf("MQTT 5.0 broker = %q, want %q", got, tc.want)
			}
			if got := v311.Servers[0].String(); got != tc.want {
				t.Errorf("MQTT 3.1.1 broker = %q, want %q", got, tc.want)
			}
			if v311.ProtocolVersion != 4 {
				t.Errorf("MQTT 3.1.1 protocol level = %d, want 4", v311.ProtocolVersion)
			}
		})
	}
}

func TestOptionsSessionAndWillSettings(t *testing.T) {
	cleanFalse := false
	opts := Options{
		BrokerURL:             "mqtt://localhost",
		ClientID:              "will-client",
		CleanStart:            &cleanFalse,
		SessionExpiryInterval: 3600,
		WillEnabled:           true,
		WillTopic:             "devices/dev1/offline",
		WillPayload:           `{"online":false}`,
		WillQoS:               1,
		WillRetained:          true,
		WillDelayInterval:     15,
	}

	v5, err := opts.MQTT5()
	if err != nil {
		t.Fatal(err)
	}
	if v5.CleanStartOnInitialConnection {
		t.Fatal("expected CleanStartOnInitialConnection=false")
	}
	if v5.SessionExpiryInterval != 3600 {
		t.Fatalf("expected SessionExpiryInterval=3600, got %d", v5.SessionExpiryInterval)
	}
	if v5.WillMessage == nil || v5.WillMessage.Topic != "devices/dev1/offline" || v5.WillMessage.QoS != 1 || !v5.WillMessage.Retain {
		t.Fatalf("unexpected MQTT 5.0 WillMessage: %+v", v5.WillMessage)
	}
	if string(v5.WillMessage.Payload) != `{"online":false}` {
		t.Fatalf("unexpected WillMessage payload: %s", string(v5.WillMessage.Payload))
	}
	if v5.WillProperties == nil || v5.WillProperties.WillDelayInterval == nil || *v5.WillProperties.WillDelayInterval != 15 {
		t.Fatalf("expected WillDelayInterval=15, got %+v", v5.WillProperties)
	}

	v311, err := opts.MQTT311()
	if err != nil {
		t.Fatal(err)
	}
	if v311.CleanSession {
		t.Fatal("expected MQTT 3.1.1 CleanSession=false")
	}
	if !v311.WillEnabled || v311.WillTopic != "devices/dev1/offline" || v311.WillQos != 1 || !v311.WillRetained {
		t.Fatalf("unexpected MQTT 3.1.1 Will config: enabled=%v topic=%q qos=%d retained=%v",
			v311.WillEnabled, v311.WillTopic, v311.WillQos, v311.WillRetained)
	}
	if string(v311.WillPayload) != `{"online":false}` {
		t.Fatalf("unexpected MQTT 3.1.1 Will payload: %s", string(v311.WillPayload))
	}

	// Nil CleanStart preserves default clean=true for backwards compatibility.
	defV5, err := (Options{BrokerURL: "mqtt://localhost", ClientID: "default-client"}).MQTT5()
	if err != nil {
		t.Fatal(err)
	}
	if !defV5.CleanStartOnInitialConnection || defV5.WillMessage != nil {
		t.Fatalf("expected default CleanStart=true and nil WillMessage, got clean=%v will=%v",
			defV5.CleanStartOnInitialConnection, defV5.WillMessage)
	}
}

func TestOptionsReceiveMaxConnectPropsAndWSHeaders(t *testing.T) {
	opts := Options{
		BrokerURL:      "wss://gateway.example.com/mqtt",
		ClientID:       "mqtt5-advanced",
		ReceiveMaximum: 32,
		ConnectUserProperties: []UserProperty{
			{Key: "tenant", Value: "acme"},
			{Key: " ", Value: "ignored"},
			{Key: "region", Value: "cn-west"},
		},
		WSHeaders: []UserProperty{
			{Key: "Authorization", Value: "Bearer tok_123"},
			{Key: "X-Custom-Edge", Value: "edge-7"},
		},
	}

	v5, err := opts.MQTT5()
	if err != nil {
		t.Fatal(err)
	}
	if v5.WebSocketCfg == nil || v5.WebSocketCfg.Header == nil {
		t.Fatal("expected WebSocketCfg.Header to be initialized when WSHeaders are set")
	}
	hdr := v5.WebSocketCfg.Header(v5.ServerUrls[0], nil)
	if hdr.Get("Authorization") != "Bearer tok_123" ||
		hdr.Get("X-Custom-Edge") != "edge-7" {
		t.Fatalf("unexpected MQTT 5.0 WebSocket headers: %+v", hdr)
	}
	if v5.ConnectPacketBuilder == nil {
		t.Fatal("expected ConnectPacketBuilder to be configured")
	}
	pkt, pktErr := v5.ConnectPacketBuilder(&paho.Connect{}, v5.ServerUrls[0])
	if pktErr != nil {
		t.Fatal(pktErr)
	}
	if pkt.Properties == nil || pkt.Properties.ReceiveMaximum == nil || *pkt.Properties.ReceiveMaximum != 32 {
		t.Fatalf("expected ReceiveMaximum=32, got %+v", pkt.Properties)
	}
	if len(pkt.Properties.User) != 2 || pkt.Properties.User[0].Key != "tenant" || pkt.Properties.User[1].Key != "region" {
		t.Fatalf("unexpected CONNECT UserProperties: %+v", pkt.Properties.User)
	}

	v311, err := opts.MQTT311()
	if err != nil {
		t.Fatal(err)
	}
	if v311.HTTPHeaders.Get("Authorization") != "Bearer tok_123" ||
		v311.HTTPHeaders.Get("X-Custom-Edge") != "edge-7" {
		t.Fatalf("unexpected MQTT 3.1.1 HTTPHeaders: %+v", v311.HTTPHeaders)
	}
}

func TestInspectCertificateFile(t *testing.T) {
	dir := t.TempDir()
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()

	writeCert := func(name string, notBefore, notAfter time.Time, dns []string) string {
		tmpl := &x509.Certificate{
			SerialNumber: big.NewInt(42),
			Subject:      pkix.Name{CommonName: "broker.example.com", Organization: []string{"MQTT Pilot Test"}},
			NotBefore:    notBefore,
			NotAfter:     notAfter,
			KeyUsage:     x509.KeyUsageDigitalSignature,
			DNSNames:     dns,
		}
		der, certErr := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
		if certErr != nil {
			t.Fatal(certErr)
		}
		p := filepath.Join(dir, name)
		data := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
		if writeErr := os.WriteFile(p, data, 0o600); writeErr != nil {
			t.Fatal(writeErr)
		}
		return p
	}

	validPath := writeCert("valid.crt", now.Add(-24*time.Hour), now.Add(30*24*time.Hour), []string{"broker.example.com"})
	expiredPath := writeCert("expired.crt", now.Add(-48*time.Hour), now.Add(-24*time.Hour), []string{"broker.example.com"})

	keyDER, err := x509.MarshalECPrivateKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	keyPath := filepath.Join(dir, "client.key")
	if err := os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}), 0o600); err != nil {
		t.Fatal(err)
	}

	res, err := InspectCertificateFile(validPath, "wss://broker.example.com:8883/mqtt")
	if err != nil {
		t.Fatal(err)
	}
	if !res.Exists || res.Kind != "certificate" || res.IsExpired || res.IsNotYetValid {
		t.Fatalf("expected valid certificate result, got %+v", res)
	}
	if res.HostnameMatch == nil || !*res.HostnameMatch {
		t.Fatalf("expected hostname match true, got %+v", res)
	}
	if res.DaysRemaining < 28 || res.DaysRemaining > 31 {
		t.Fatalf("unexpected remaining days: %d", res.DaysRemaining)
	}

	mismatchRes, err := InspectCertificateFile(validPath, "mqtts://wrong.example.com")
	if err != nil {
		t.Fatal(err)
	}
	if mismatchRes.HostnameMatch == nil || *mismatchRes.HostnameMatch {
		t.Fatalf("expected hostname mismatch false, got %+v", mismatchRes)
	}

	expiredRes, err := InspectCertificateFile(expiredPath, "broker.example.com")
	if err != nil {
		t.Fatal(err)
	}
	if !expiredRes.IsExpired {
		t.Fatalf("expected IsExpired=true, got %+v", expiredRes)
	}

	keyRes, err := InspectCertificateFile(keyPath, "broker.example.com")
	if err != nil {
		t.Fatal(err)
	}
	if !keyRes.Exists || keyRes.Kind != "private_key" {
		t.Fatalf("expected private_key detection, got %+v", keyRes)
	}
}
