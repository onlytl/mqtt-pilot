package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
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

	devModeEnabled atomic.Bool
	mainWindowMu   sync.RWMutex
	mainWindow     *mygo.Window
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func currentMainPage() *mygo.Page {
	mainWindowMu.RLock()
	win := mainWindow
	mainWindowMu.RUnlock()
	if win == nil {
		return nil
	}
	return win.Page()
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

	sysSvc := workspace.NewSystemWithDevTools(db, appVersion, &devModeEnabled, &workspace.DevToolsHooks{
		Open: func() {
			if page := currentMainPage(); page != nil {
				page.OpenDevTools()
			}
		},
		Close: func() {
			if page := currentMainPage(); page != nil {
				page.CloseDevTools()
			}
		},
		Toggle: func() {
			if page := currentMainPage(); page != nil {
				page.ToggleDevTools()
			}
		},
		IsOpen: func() bool {
			if page := currentMainPage(); page != nil {
				return page.IsDevToolsOpened()
			}
			return false
		},
	})

	mygo.Bind(connSvc)
	mygo.Bind(subSvc)
	mygo.Bind(mqttSvc)
	mygo.Bind(sysSvc)
	return mygo.App.Run()
}

func openWindow() {
	win := mygo.NewWindow(mygo.WindowOptions{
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
		Page: mygo.PageOptions{
			DevTools: mygo.DevToolsEnabled,
		},
	})

	mainWindowMu.Lock()
	mainWindow = win
	mainWindowMu.Unlock()

	if page := win.Page(); page != nil {
		page.OnContextMenu(func(e *mygo.ContextMenuEvent) {
			configureNativeContextMenu(page, e, devModeEnabled.Load())
		})
	}
}

func configureNativeContextMenu(page *mygo.Page, e *mygo.ContextMenuEvent, devMode bool) {
	if e == nil || e.Menu == nil {
		return
	}

	if e.Editable {
		allowed := map[string]bool{
			mygo.ContextMenuUndo:               true,
			mygo.ContextMenuRedo:               true,
			mygo.ContextMenuCut:                true,
			mygo.ContextMenuCopy:               true,
			mygo.ContextMenuPaste:              true,
			mygo.ContextMenuPasteAndMatchStyle: true,
			mygo.ContextMenuDelete:             true,
			mygo.ContextMenuSelectAll:          true,
		}
		if devMode {
			allowed[mygo.ContextMenuInspect] = true
		}
		if filterNativeMenuItems(e.Menu, allowed) == 0 {
			e.PreventDefault()
		}
		return
	}

	if e.SelectionText != "" {
		allowed := map[string]bool{
			mygo.ContextMenuCopy:      true,
			mygo.ContextMenuSelectAll: true,
		}
		if devMode {
			allowed[mygo.ContextMenuInspect] = true
		}
		if filterNativeMenuItems(e.Menu, allowed) == 0 {
			e.PreventDefault()
		}
		return
	}

	if !devMode {
		e.PreventDefault()
		return
	}

	// Developer Mode on non-editable background surfaces: keep Inspect and add concise console/reload tools.
	filterNativeMenuItems(e.Menu, map[string]bool{
		mygo.ContextMenuInspect: true,
	})
	e.Menu.Append(
		&mygo.MenuItem{
			Label: "打开/关闭开发者控制台",
			Click: func(*mygo.MenuItem, *mygo.Window) {
				page.ToggleDevTools()
			},
		},
		mygo.Separator(),
		&mygo.MenuItem{
			Label: "重新加载页面",
			Click: func(*mygo.MenuItem, *mygo.Window) {
				page.Reload()
			},
		},
	)
}

func filterNativeMenuItems(menu *mygo.Menu, allowed map[string]bool) int {
	visibleCount := 0
	for _, item := range menu.Items() {
		if item.Type == mygo.MenuItemSeparator {
			continue
		}
		if allowed[item.ID] {
			visibleCount++
		} else {
			item.SetVisible(false)
		}
	}
	return visibleCount
}
