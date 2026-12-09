package mqttclient

import (
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/eclipse/paho.golang/autopaho"
	"github.com/eclipse/paho.golang/paho"
	mqtt311 "github.com/eclipse/paho.mqtt.golang"
)

const (
	defaultKeepAlive       = 30 * time.Second
	defaultConnectTimeout  = 10 * time.Second
	defaultReconnectPeriod = 4 * time.Second
	mqtt311ProtocolVersion = 4 // MQTT 3.1.1 protocol level in the CONNECT packet.
)

// Options contains the connection settings shared by both MQTT clients.
// Pass the username and password separately from BrokerURL.
type Options struct {
	BrokerURL             string
	ClientID              string
	Username              string
	Password              string
	TLSConfig             *tls.Config
	KeepAlive             time.Duration
	ConnectTimeout        time.Duration
	AutoReconnect         bool
	ReconnectPeriod       time.Duration
	CleanStart            *bool
	SessionExpiryInterval uint32
	WillEnabled           bool
	WillTopic             string
	WillPayload           string
	WillQoS               byte
	WillRetained          bool
	WillDelayInterval     uint32
	ReceiveMaximum        uint16
	ConnectUserProperties []UserProperty
	WSHeaders             []UserProperty
}

func (o Options) effectiveCleanStart() bool {
	if o.CleanStart == nil {
		return true
	}
	return *o.CleanStart
}

func (o Options) effectiveKeepAlive() time.Duration {
	if o.KeepAlive > 0 {
		return o.KeepAlive
	}
	if o.KeepAlive == 0 && o.ConnectTimeout == 0 {
		return defaultKeepAlive
	}
	return o.KeepAlive
}

func (o Options) effectiveConnectTimeout() time.Duration {
	if o.ConnectTimeout > 0 {
		return o.ConnectTimeout
	}
	return defaultConnectTimeout
}

func (o Options) effectiveReconnectPeriod() time.Duration {
	if o.ReconnectPeriod > 0 {
		return o.ReconnectPeriod
	}
	return defaultReconnectPeriod
}

// MQTT5 prepares AutoPaho settings for an MQTT 5.0 connection.
func (o Options) MQTT5() (autopaho.ClientConfig, error) {
	broker, err := parseBroker(o.BrokerURL)
	if err != nil {
		return autopaho.ClientConfig{}, err
	}
	keepAliveSec := uint16(o.effectiveKeepAlive() / time.Second)
	timeout := o.effectiveConnectTimeout()
	reconnectDelay := o.effectiveReconnectPeriod()

	cfg := autopaho.ClientConfig{
		ServerUrls:                    []*url.URL{broker},
		TlsCfg:                        o.TLSConfig.Clone(),
		KeepAlive:                     keepAliveSec,
		ConnectTimeout:                timeout,
		ConnectRetryDelay:             reconnectDelay,
		CleanStartOnInitialConnection: o.effectiveCleanStart(),
		SessionExpiryInterval:         o.SessionExpiryInterval,
		ConnectUsername:               o.Username,
		ConnectPassword:               []byte(o.Password),
		ClientConfig:                  paho.ClientConfig{ClientID: o.ClientID},
	}
	if willTopic := strings.TrimSpace(o.WillTopic); o.WillEnabled && willTopic != "" {
		cfg.WillMessage = &paho.WillMessage{
			Retain:  o.WillRetained,
			Payload: []byte(o.WillPayload),
			Topic:   willTopic,
			QoS:     o.WillQoS,
		}
		if o.WillDelayInterval > 0 {
			delay := o.WillDelayInterval
			cfg.WillProperties = &paho.WillProperties{
				WillDelayInterval: &delay,
			}
		}
	}
	if o.ReceiveMaximum > 0 || len(o.ConnectUserProperties) > 0 {
		receiveMax := o.ReceiveMaximum
		userProps := append([]UserProperty(nil), o.ConnectUserProperties...)
		cfg.ConnectPacketBuilder = func(cp *paho.Connect, _ *url.URL) (*paho.Connect, error) {
			if cp.Properties == nil {
				cp.Properties = &paho.ConnectProperties{}
			}
			if receiveMax > 0 {
				v := receiveMax
				cp.Properties.ReceiveMaximum = &v
			}
			for _, item := range userProps {
				if key := strings.TrimSpace(item.Key); key != "" {
					cp.Properties.User.Add(key, item.Value)
				}
			}
			return cp, nil
		}
	}
	if len(o.WSHeaders) > 0 {
		hdr := buildHTTPHeader(o.WSHeaders)
		if len(hdr) > 0 {
			cfg.WebSocketCfg = &autopaho.WebSocketConfig{
				Header: func(_ *url.URL, _ *tls.Config) http.Header {
					return hdr.Clone()
				},
			}
		}
	}
	return cfg, nil
}

// MQTT311 prepares Paho settings for an MQTT 3.1.1 connection.
func (o Options) MQTT311() (*mqtt311.ClientOptions, error) {
	broker, err := parseBroker(o.BrokerURL)
	if err != nil {
		return nil, err
	}
	opts := mqtt311.NewClientOptions().
		AddBroker(broker.String()).
		SetProtocolVersion(mqtt311ProtocolVersion).
		SetClientID(o.ClientID).
		SetUsername(o.Username).
		SetPassword(o.Password).
		SetTLSConfig(o.TLSConfig.Clone()).
		SetKeepAlive(o.effectiveKeepAlive()).
		SetConnectTimeout(o.effectiveConnectTimeout()).
		SetCleanSession(o.effectiveCleanStart()).
		SetAutoReconnect(o.AutoReconnect).
		SetConnectRetry(o.AutoReconnect).
		SetConnectRetryInterval(o.effectiveReconnectPeriod())
	if willTopic := strings.TrimSpace(o.WillTopic); o.WillEnabled && willTopic != "" {
		opts.SetWill(willTopic, o.WillPayload, o.WillQoS, o.WillRetained)
	}
	if len(o.WSHeaders) > 0 {
		if hdr := buildHTTPHeader(o.WSHeaders); len(hdr) > 0 {
			opts.SetHTTPHeaders(hdr)
		}
	}
	return opts, nil
}

func buildHTTPHeader(items []UserProperty) http.Header {
	hdr := make(http.Header)
	for _, item := range items {
		key := strings.TrimSpace(item.Key)
		if key == "" {
			continue
		}
		hdr.Add(key, item.Value)
	}
	return hdr
}

func parseBroker(address string) (*url.URL, error) {
	broker, err := url.Parse(strings.TrimSpace(address))
	if err != nil || broker.Hostname() == "" || broker.Fragment != "" {
		return nil, errors.New("invalid MQTT broker URL")
	}
	if broker.User != nil {
		return nil, errors.New("MQTT broker credentials must be supplied separately from the URL")
	}

	// Use the same transport names and default ports for both Paho libraries.
	var defaultPort string
	switch broker.Scheme {
	case "mqtt", "tcp":
		broker.Scheme, defaultPort = "tcp", "1883"
	case "mqtts", "tls", "ssl":
		broker.Scheme, defaultPort = "tls", "8883"
	case "ws", "wss":
		return broker, nil // Standard WebSocket ports are resolved by the dialer.
	default:
		return nil, fmt.Errorf("unsupported MQTT transport %q", broker.Scheme)
	}
	if broker.Port() == "" {
		broker.Host = net.JoinHostPort(broker.Hostname(), defaultPort)
	}
	return broker, nil
}
