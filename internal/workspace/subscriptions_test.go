package workspace

import (
	"path/filepath"
	"testing"

	"mqtt-pilot/internal/storage"
)

func TestSubscriptionFoldersStayWithinTheirConnection(t *testing.T) {
	ctx := t.Context()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "workspace.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	connections := NewConnections(db)
	createConnection := func(name string) int64 {
		t.Helper()
		connection, err := connections.SaveConnection(ctx, Connection{
			Name: name, BrokerURL: "mqtt://localhost", ProtocolVersion: "5.0",
		})
		if err != nil {
			t.Fatal(err)
		}
		return connection.ID
	}
	broker, otherBroker := createConnection("本机"), createConnection("测试")
	subscriptions := NewSubscriptions(db)
	parent, err := subscriptions.SaveFolder(ctx, TopicFolder{ConnectionID: broker, Name: "设备"})
	if err != nil {
		t.Fatal(err)
	}
	child, err := subscriptions.SaveFolder(ctx, TopicFolder{ConnectionID: broker, ParentID: parent.ID, Name: "状态"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := subscriptions.SaveFolder(ctx, TopicFolder{ConnectionID: otherBroker, ParentID: parent.ID, Name: "越界目录"}); err == nil {
		t.Fatal("accepted a parent folder owned by another connection")
	}
	if _, err := subscriptions.SaveFolder(ctx, TopicFolder{ID: parent.ID, ConnectionID: broker, ParentID: child.ID, Name: parent.Name}); err == nil {
		t.Fatal("accepted a folder move that creates a cycle")
	}

	wanted := Subscription{ConnectionID: broker, FolderID: child.ID, TopicFilter: "$share/ui/devices/+/status/#", QoS: 1, Alias: "设备状态流", Enabled: true}
	saved, err := subscriptions.SaveSubscription(ctx, wanted)
	if err != nil {
		t.Fatal(err)
	}
	disabled, err := subscriptions.SetSubscriptionEnabled(ctx, broker, saved.ID, false)
	if err != nil || disabled.Enabled {
		t.Fatalf("expected subscription to be disabled, got sub=%+v err=%v", disabled, err)
	}
	reEnabled, err := subscriptions.SetSubscriptionEnabled(ctx, broker, saved.ID, true)
	if err != nil || !reEnabled.Enabled {
		t.Fatalf("expected subscription to be re-enabled, got sub=%+v err=%v", reEnabled, err)
	}
	colored, err := subscriptions.SetSubscriptionColor(ctx, broker, saved.ID, "Blue")
	if err != nil || colored.Color != "blue" {
		t.Fatalf("expected normalized color blue, got sub=%+v err=%v", colored, err)
	}
	saved.Color = "blue"
	clearedColor, err := subscriptions.SetSubscriptionColor(ctx, broker, saved.ID, "invalid-color")
	if err != nil || clearedColor.Color != "" {
		t.Fatalf("expected invalid color to clear to empty string, got sub=%+v err=%v", clearedColor, err)
	}
	saved, err = subscriptions.SetSubscriptionColor(ctx, broker, saved.ID, "green")
	if err != nil || saved.Color != "green" {
		t.Fatalf("expected color green, got sub=%+v err=%v", saved, err)
	}

	extraSub, err := subscriptions.SaveSubscription(ctx, Subscription{
		ConnectionID: broker,
		FolderID:     parent.ID,
		TopicFilter:  "alerts/#",
		QoS:          2,
		Enabled:      true,
		Color:        "red",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := subscriptions.SaveSubscription(ctx, Subscription{ConnectionID: broker, TopicFilter: "devices/#/status"}); err == nil {
		t.Fatal("accepted an invalid MQTT wildcard position")
	}
	if _, err := subscriptions.SaveSubscription(ctx, Subscription{ConnectionID: otherBroker, FolderID: child.ID, TopicFilter: "devices/#"}); err == nil {
		t.Fatal("accepted a subscription folder owned by another connection")
	}
	if err := subscriptions.DeleteSubscription(ctx, otherBroker, saved.ID); err != nil {
		t.Fatal(err)
	}
	if err := subscriptions.DeleteFolder(ctx, broker, child.ID); err != nil {
		t.Fatal(err)
	}

	catalog, err := subscriptions.List(ctx, broker)
	if err != nil {
		t.Fatal(err)
	}
	saved.FolderID = parent.ID
	if err := subscriptions.Reorder(ctx, broker, ReorderNodeRequest{
		Kind:           "entry",
		ID:             extraSub.ID,
		TargetParentID: parent.ID,
		OrderedIDs:     []int64{extraSub.ID, saved.ID},
	}); err != nil {
		t.Fatal(err)
	}
	extraSub.Position = 0
	saved.Position = 1
	if len(catalog.Folders) != 1 || catalog.Folders[0] != parent || len(catalog.Subscriptions) != 2 {
		t.Fatalf("unexpected catalog before reorder check: %+v", catalog)
	}
	reorderedCatalog, err := subscriptions.List(ctx, broker)
	if err != nil {
		t.Fatal(err)
	}
	if reorderedCatalog.Subscriptions[0] != extraSub || reorderedCatalog.Subscriptions[1] != saved {
		t.Fatalf("unexpected reordered subscriptions: %+v", reorderedCatalog.Subscriptions)
	}
	otherCatalog, err := subscriptions.List(ctx, otherBroker)
	if err != nil {
		t.Fatal(err)
	}
	if len(otherCatalog.Folders) != 0 || len(otherCatalog.Subscriptions) != 0 {
		t.Fatalf("unrelated connection contains subscription data: %+v", otherCatalog)
	}

	// Verify batch enable/disable toggles only changed rows and returns exact count.
	disabledCount, err := subscriptions.SetAllSubscriptionsEnabled(ctx, broker, false)
	if err != nil {
		t.Fatalf("disable all subscriptions: %v", err)
	}
	if disabledCount != 2 {
		t.Fatalf("expected 2 disabled subscriptions, got %d", disabledCount)
	}
	secondDisable, err := subscriptions.SetAllSubscriptionsEnabled(ctx, broker, false)
	if err != nil {
		t.Fatalf("second disable all subscriptions: %v", err)
	}
	if secondDisable != 0 {
		t.Fatalf("expected 0 when already disabled, got %d", secondDisable)
	}
	enabledCount, err := subscriptions.SetAllSubscriptionsEnabled(ctx, broker, true)
	if err != nil {
		t.Fatalf("enable all subscriptions: %v", err)
	}
	if enabledCount != 2 {
		t.Fatalf("expected 2 enabled subscriptions, got %d", enabledCount)
	}
	afterEnable, err := subscriptions.List(ctx, broker)
	if err != nil {
		t.Fatal(err)
	}
	for _, sub := range afterEnable.Subscriptions {
		if !sub.Enabled {
			t.Fatalf("expected subscription %d to be enabled after SetAllSubscriptionsEnabled(true)", sub.ID)
		}
	}
}
