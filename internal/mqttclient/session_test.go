package mqttclient

import (
	"errors"
	"strings"
	"testing"

	"github.com/eclipse/paho.golang/paho"
)

func TestFormatSubackError(t *testing.T) {
	if err := formatSubackError(&paho.Suback{Reasons: []byte{0x00, 0x01}}, nil); err != nil {
		t.Fatalf("expected nil error for granted QoS codes, got %v", err)
	}

	err := formatSubackError(&paho.Suback{
		Reasons:    []byte{0x87},
		Properties: &paho.SubackProperties{ReasonString: ""},
	}, errors.New("failed to subscribe to topic: "))
	if err == nil {
		t.Fatal("expected error for 0x87 SUBACK code")
	}
	msg := err.Error()
	if !strings.Contains(msg, "0x87 Not authorized") {
		t.Fatalf("expected 0x87 Not authorized in %q", msg)
	}
	if strings.HasSuffix(msg, ":") {
		t.Fatalf("unexpected trailing colon in %q", msg)
	}

	withReason := formatSubackError(&paho.Suback{
		Reasons:    []byte{0x8F},
		Properties: &paho.SubackProperties{ReasonString: "ACL denied"},
	}, nil)
	if withReason == nil || !strings.Contains(withReason.Error(), "0x8F Topic Filter invalid: ACL denied") {
		t.Fatalf("unexpected formatted reason error: %v", withReason)
	}

	rawOnly := formatSubackError(nil, errors.New("failed to subscribe to topic: "))
	if rawOnly == nil || strings.HasSuffix(rawOnly.Error(), ":") || !strings.Contains(rawOnly.Error(), "failed to subscribe to topic") {
		t.Fatalf("unexpected raw fallback error: %v", rawOnly)
	}
}
