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

const appName = "mqtt-pilot"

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
	mygo.Bind(workspace.NewConnections(db))
	mygo.Bind(workspace.NewSubscriptions(db))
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
		// Match the workspace background before the page loads.
		BackgroundColor: "light-dark(#f3f6f7, #1b1b1b)",
		StateKey:        "main",
		URL:             "/",
	})
}
