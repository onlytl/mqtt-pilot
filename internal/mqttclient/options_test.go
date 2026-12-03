package mqttclient

import "testing"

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
