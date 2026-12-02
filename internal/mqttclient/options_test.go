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
