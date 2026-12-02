package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/egoist/mygo"

	"mqtt-pilot/internal/storage"
)

const appName = "mqtt-pilot"

// Greeter is callable from the frontend: `mygo generate` turns its methods
// into typed TypeScript functions in src/mygo.ts.
type Greeter struct{}

// Greet returns a greeting for name.
func (Greeter) Greet(name string) string {
	if name == "" {
		name = "stranger"
	}
	return "Hello, " + name + "! This message comes from Go."
}

// SystemInfo describes the machine the app runs on.
type SystemInfo struct {
	OS        string `json:"os"`
	Arch      string `json:"arch"`
	GoVersion string `json:"goVersion"`
}

// Info returns information about the system.
func (Greeter) Info() SystemInfo {
	return SystemInfo{OS: runtime.GOOS, Arch: runtime.GOARCH, GoVersion: runtime.Version()}
}

// Tick is sent to the page every second.
var Tick = mygo.NewEvent[time.Time]("tick")

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	mygo.App.SetName(appName)
	mygo.Bind(Greeter{})
	mygo.App.WhenReady(openWindow)

	// MyGo runs this entry point to generate bindings without starting the app.
	if os.Getenv("MYGO_GENERATE") != "" {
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
	return mygo.App.Run()
}

func openWindow() {
	win := mygo.NewWindow(mygo.WindowOptions{
		Title:     appName,
		Width:     960,
		Height:    640,
		MinWidth:  480,
		MinHeight: 360,
		// Match the Neutral theme's body colors before the page loads.
		BackgroundColor: "light-dark(#f1f1f1, #1b1b1b)",
		StateKey:        "main",
		URL:             "/",
	})
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for t := range ticker.C {
			if Tick.Emit(win, t) != nil {
				return // the window was closed
			}
		}
	}()
}
