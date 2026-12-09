package mqttclient

import (
	"context"
	"net"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/eclipse/paho.mqtt.golang/packets"
)

// startSubackBroker311 uses valid MQTT 3.1.1 CONNACK and SUBACK responses
// to model a broker's subscription policy without an external service.
func startSubackBroker311(t *testing.T, grant func(string) byte) (Options, <-chan net.Conn) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	conns := make(chan net.Conn, 8)
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				_ = conn.SetDeadline(time.Now().Add(15 * time.Second))
				packet, err := packets.ReadPacket(conn)
				if err != nil {
					return
				}
				if _, ok := packet.(*packets.ConnectPacket); !ok {
					return
				}
				if err := packets.NewControlPacket(packets.Connack).Write(conn); err != nil {
					return
				}
				conns <- conn
				for {
					packet, err := packets.ReadPacket(conn)
					if err != nil {
						return
					}
					if unsub, ok := packet.(*packets.UnsubscribePacket); ok {
						ack := packets.NewControlPacket(packets.Unsuback).(*packets.UnsubackPacket)
						ack.MessageID = unsub.MessageID
						if err := ack.Write(conn); err != nil {
							return
						}
						continue
					}
					sub, ok := packet.(*packets.SubscribePacket)
					if !ok {
						return
					}
					ack := packets.NewControlPacket(packets.Suback).(*packets.SubackPacket)
					ack.MessageID = sub.MessageID
					for _, filter := range sub.Topics {
						ack.ReturnCodes = append(ack.ReturnCodes, grant(filter))
					}
					if err := ack.Write(conn); err != nil {
						return
					}
				}
			}()
		}
	}()
	return Options{BrokerURL: "mqtt://" + listener.Addr().String(), ClientID: "suback-test", ConnectTimeout: 3 * time.Second}, conns
}

func TestMQTT311InitialSubackReportsRejectedFilter(t *testing.T) {
	opts, _ := startSubackBroker311(t, func(filter string) byte {
		if filter == "denied" {
			return 0x80
		}
		return 0
	})
	s, err := NewSession(context.Background(), "3.1.1", opts, []SubscriptionSpec{
		{TopicFilter: "allowed", QoS: 2}, {TopicFilter: "denied", QoS: 1},
	}, SessionCallbacks{})
	if s != nil {
		_ = s.Close(context.Background())
	}
	if err == nil || !strings.Contains(err.Error(), `"denied" (SUBACK 0x80)`) || strings.Contains(err.Error(), `"allowed"`) {
		t.Fatalf("expected only the rejected filter in the error, got %v", err)
	}
}

func TestMQTT311SubackDuringLiveRunAndReconnect(t *testing.T) {
	var denyTelemetry atomic.Bool
	opts, conns := startSubackBroker311(t, func(filter string) byte {
		if filter == "denied" || (filter == "telemetry" && denyTelemetry.Load()) {
			return 0x80
		}
		return 0
	})
	opts.AutoReconnect = true
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	diagnostics := make(chan DiagnosticEvent, 32)
	desired := []SubscriptionSpec{{TopicFilter: "telemetry", QoS: 2}}
	s, err := NewSession(ctx, "3.1.1", opts, desired, SessionCallbacks{
		LoadSubscriptions: func(context.Context) ([]SubscriptionSpec, error) { return desired, nil },
		OnDiagnostic:      func(event DiagnosticEvent) { diagnostics <- event },
	})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close(context.Background())

	if err := s.Subscribe(ctx, "telemetry", 2); err != nil {
		t.Fatalf("a lower granted QoS must still succeed: %v", err)
	}
	if err := s.Subscribe(ctx, "denied", 1); err == nil || !strings.Contains(err.Error(), "0x80") {
		t.Fatalf("rejected live subscription must return the broker's code, got %v", err)
	}

	select {
	case conn := <-conns:
		denyTelemetry.Store(true)
		_ = conn.Close()
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	for {
		select {
		case event := <-diagnostics:
			if event.Summary == "Reconcile subscriptions after reconnect failed" {
				if !strings.Contains(event.Detail, `"telemetry" (SUBACK 0x80)`) {
					t.Fatalf("unexpected reconnect error: %s", event.Detail)
				}
				return
			}
		case <-ctx.Done():
			t.Fatal("reconnect did not report the rejected filter")
		}
	}
}
