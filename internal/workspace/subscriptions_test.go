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
	if len(catalog.Folders) != 1 || catalog.Folders[0] != parent || len(catalog.Subscriptions) != 1 || catalog.Subscriptions[0] != saved {
		t.Fatalf("unexpected catalog after deleting child folder: %+v", catalog)
	}
	otherCatalog, err := subscriptions.List(ctx, otherBroker)
	if err != nil {
		t.Fatal(err)
	}
	if len(otherCatalog.Folders) != 0 || len(otherCatalog.Subscriptions) != 0 {
		t.Fatalf("unrelated connection contains subscription data: %+v", otherCatalog)
	}
}
