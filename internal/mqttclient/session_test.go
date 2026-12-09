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

func TestPublishPropertiesRoundTrip(t *testing.T) {
	if got := toPahoPublishProperties(nil); got != nil {
		t.Fatalf("expected nil paho properties for nil input, got %+v", got)
	}
	if got := toPahoPublishProperties(&MessageProperties{}); got != nil {
		t.Fatalf("expected nil paho properties for empty input, got %+v", got)
	}

	pfi := byte(1)
	expiry := uint32(120)
	alias := uint16(7)
	src := &MessageProperties{
		PayloadFormatIndicator: &pfi,
		ContentType:            "application/json",
		MessageExpiryInterval:  &expiry,
		ResponseTopic:          "devices/1/reply",
		CorrelationData:        "req-9876",
		TopicAlias:             &alias,
		UserProperties: []UserProperty{
			{Key: "traceId", Value: "abc-123"},
			{Key: " ", Value: "ignored"},
		},
	}

	pp := toPahoPublishProperties(src)
	if pp == nil || pp.PayloadFormat == nil || *pp.PayloadFormat != 1 || pp.ContentType != "application/json" ||
		pp.MessageExpiry == nil || *pp.MessageExpiry != 120 || pp.ResponseTopic != "devices/1/reply" ||
		string(pp.CorrelationData) != "req-9876" || pp.TopicAlias == nil || *pp.TopicAlias != 7 || len(pp.User) != 1 {
		t.Fatalf("unexpected encoded paho properties: %+v", pp)
	}

	decoded := extractPahoPublishProperties(pp)
	if decoded == nil || decoded.PayloadFormatIndicator == nil || *decoded.PayloadFormatIndicator != 1 ||
		decoded.ContentType != "application/json" ||
		decoded.MessageExpiryInterval == nil || *decoded.MessageExpiryInterval != 120 ||
		decoded.ResponseTopic != "devices/1/reply" || decoded.CorrelationData != "req-9876" ||
		decoded.TopicAlias == nil || *decoded.TopicAlias != 7 || len(decoded.UserProperties) != 1 ||
		decoded.UserProperties[0].Key != "traceId" || decoded.UserProperties[0].Value != "abc-123" {
		t.Fatalf("unexpected decoded properties: %+v", decoded)
	}
}

func TestMQTT5ReasonCodeName(t *testing.T) {
	cases := []struct {
		code byte
		want string
	}{
		{0x00, "Success / Granted QoS 0"},
		{0x87, "Not authorized"},
		{0x8F, "Topic Filter invalid"},
		{0x97, "Quota exceeded"},
		{0xFA, "Reason Code 0xFA"},
	}
	for _, tc := range cases {
		if got := MQTT5ReasonCodeName(tc.code); got != tc.want {
			t.Errorf("MQTT5ReasonCodeName(0x%02X) = %q, want %q", tc.code, got, tc.want)
		}
	}
}

func TestPublishResponseError(t *testing.T) {
	transportErr := errors.New("connection closed")
	if err := publishResponseError(nil, transportErr); !errors.Is(err, transportErr) {
		t.Fatalf("transport error not preserved: %v", err)
	}
	for _, code := range []byte{0, 0x10} {
		if err := publishResponseError(&paho.PublishResponse{ReasonCode: code}, nil); err != nil {
			t.Fatalf("success response 0x%02x yielded %v", code, err)
		}
	}
	rejected := &paho.PublishResponse{
		ReasonCode: 0x97,
		Properties: &paho.PublishResponseProperties{ReasonString: "publish limit exceeded"},
	}
	if err := publishResponseError(rejected, nil); err == nil ||
		!strings.Contains(err.Error(), "0x97 Quota exceeded") ||
		!strings.Contains(err.Error(), "publish limit exceeded") {
		t.Fatalf("negative acknowledgement not surfaced: %v", err)
	}
}
