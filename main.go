package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/egoist/mygo"

	"mqtt-pilot/internal/storage"
	"mqtt-pilot/internal/workspace"
)

const (
	appName    = "mqtt-pilot"
	appVersion = "0.1.0"
)

var (
	mqttMessageEvent = mygo.NewEvent[workspace.Message]("mqtt:message")
	mqttStateEvent   = mygo.NewEvent[workspace.ConnectionStateEvent]("mqtt:state")
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	mygo.App.SetName(appName)
	mygo.App.WhenReady(openWindow)

	// MyGo runs this entry point to generate bindings without starting the app.
	if os.Getenv("MYGO_GENERATE") != "" {
		mygo.Bind(workspace.NewConnections(nil))
		mygo.Bind(workspace.NewSubscriptions(nil))
		mygo.Bind(workspace.NewMQTT(nil, nil, nil))
		mygo.Bind(workspace.NewSystem(nil, appVersion))
		return mygo.App.Run()
	}

	dataDir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return fmt.Errorf("resolve application data directory: %w", err)
	}

	// Open SQLite before the native event loop starts so startup I/O cannot block it.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	db, err := storage.Open(ctx, filepath.Join(dataDir, "mqtt-pilot.sqlite3"))
	cancel()
	if err != nil {
		return err
	}
	defer func() {
		if err := db.Close(); err != nil {
			log.Printf("close SQLite database: %v", err)
		}
	}()

	mqttSvc := workspace.NewMQTT(
		db,
		func(msg workspace.Message) {
			_ = mqttMessageEvent.Broadcast(msg)
		},
		func(ev workspace.ConnectionStateEvent) {
			_ = mqttStateEvent.Broadcast(ev)
		},
	)
	defer mqttSvc.CloseAll()

	connSvc := workspace.NewConnections(db)
	connSvc.SetRuntime(mqttSvc)

	subSvc := workspace.NewSubscriptions(db)
	subSvc.SetRuntime(mqttSvc)

	mygo.Bind(connSvc)
	mygo.Bind(subSvc)
	mygo.Bind(mqttSvc)
	mygo.Bind(workspace.NewSystem(db, appVersion))
	return mygo.App.Run()
}

func openWindow() {
	mygo.NewWindow(mygo.WindowOptions{
		Title:             "MQTT Pilot",
		Width:             1160,
		Height:            720,
		MinWidth:          680,
		MinHeight:         420,
		TitleBarStyle:     mygo.TitleBarHidden,
		HideWindowButtons: true,
		// Match the Astryx neutral body background before the page loads.
		BackgroundColor: "light-dark(#f1f1f1, #1b1b1b)",
		StateKey:        "main",
		URL:             "/",
	})
}
