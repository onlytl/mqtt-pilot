package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"

	"mqtt-pilot/internal/storage"
	"mqtt-pilot/internal/workspace"
)

const (
	appName    = "mqtt-pilot"
	githubRepo = "onlytl/mqtt-pilot"
)

var (
	appVersion = "0.4.0"

	mqttMessageEvent     = mygo.NewEvent[workspace.Message]("mqtt:message")
	mqttSysMessageEvent  = mygo.NewEvent[workspace.Message]("mqtt:sysMessage")
	mqttStateEvent       = mygo.NewEvent[workspace.ConnectionStateEvent]("mqtt:state")
	mqttDiagEvent        = mygo.NewEvent[workspace.ConnectionDiagEvent]("mqtt:diagnostic")
	simulatorStatusEvent = mygo.NewEvent[workspace.SimulatorStatus]("simulator:status")
	backupUpdatedEvent   = mygo.NewEvent[workspace.BackupOverview]("backup:updated")
	cloudSyncEvent       = mygo.NewEvent[workspace.CloudSyncEvent]("cloud:sync")
	updateProgressEvent  = mygo.NewEvent[workspace.UpdateProgressEvent]("update:progress")

	devModeEnabled atomic.Bool
	mainWindowMu   sync.RWMutex
	mainWindow     *mygo.Window

	exportDirMu   sync.Mutex
	lastExportDir string
)

func resolveAppVersion() string {
	if v := strings.TrimPrefix(strings.TrimSpace(mygo.App.Version()), "v"); v != "" {
		return v
	}
	return strings.TrimPrefix(strings.TrimSpace(appVersion), "v")
}

type mygoNativeUpdateAdapter struct {
	up *mygo.Update
}

func (a mygoNativeUpdateAdapter) Version() string { return a.up.Version }
func (a mygoNativeUpdateAdapter) Notes() string   { return a.up.Notes }
func (a mygoNativeUpdateAdapter) Date() time.Time { return a.up.Date }
func (a mygoNativeUpdateAdapter) Install(ctx context.Context, onProgress func(downloaded, total int64)) error {
	return a.up.Install(ctx, onProgress)
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func currentMainWindow() *mygo.Window {
	mainWindowMu.RLock()
	win := mainWindow
	mainWindowMu.RUnlock()
	return win
}

func currentMainPage() *mygo.Page {
	win := currentMainWindow()
	if win == nil {
		return nil
	}
	return win.Page()
}

func applyNativeAppIcon(pngBytes []byte) error {
	var firstErr error
	if win := currentMainWindow(); win != nil {
		if err := win.SetIcon(pngBytes); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	if err := mygo.App.Dock.SetIcon(pngBytes); err != nil && firstErr == nil {
		firstErr = err
	}
	return firstErr
}

func run() error {
	mygo.App.SetName(appName)
	mygo.App.WhenReady(openWindow)

	// MyGo runs this entry point to generate bindings without starting the app.
	if os.Getenv("MYGO_GENERATE") != "" {
		mygo.Bind(workspace.NewConnections(nil))
		mygo.Bind(workspace.NewSubscriptions(nil))
		mygo.Bind(workspace.NewTemplates(nil))
		mygo.Bind(workspace.NewMQTT(nil, nil, nil))
		mygo.Bind(workspace.NewSimulator(nil, nil))
		mygo.Bind(workspace.NewBackup(nil, "", "", nil))
		mygo.Bind(workspace.NewCloudSync(nil, "", nil))
		mygo.Bind(workspace.NewSystem(nil, appVersion))
		mygo.Bind(workspace.NewUpdater(githubRepo, appVersion, nil))
		return mygo.App.Run()
	}

	dataDir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return fmt.Errorf("resolve application data directory: %w", err)
	}

	// Open SQLite before the native event loop starts so startup I/O cannot block it.
	dbPath := filepath.Join(dataDir, "mqtt-pilot.sqlite3")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	db, err := storage.Open(ctx, dbPath)
	cancel()
	if err != nil {
		return err
	}
	defer func() {
		if err := db.Close(); err != nil {
			log.Printf("close SQLite database: %v", err)
		}
	}()

	mqttSvc := workspace.NewMQTTWithHandlers(
		db,
		func(msg workspace.Message) {
			_ = mqttMessageEvent.Broadcast(msg)
		},
		func(msg workspace.Message) {
			_ = mqttSysMessageEvent.Broadcast(msg)
		},
		func(ev workspace.ConnectionStateEvent) {
			_ = mqttStateEvent.Broadcast(ev)
		},
		func(ev workspace.ConnectionDiagEvent) {
			_ = mqttDiagEvent.Broadcast(ev)
		},
	)
	defer mqttSvc.CloseAll()

	simSvc := workspace.NewSimulator(db, func(st workspace.SimulatorStatus) {
		_ = simulatorStatusEvent.Broadcast(st)
	})
	defer simSvc.CloseAll()

	backupSvc := workspace.NewBackup(db, dataDir, resolveAppVersion(), &workspace.BackupHooks{
		OpenPath: mygo.Shell.OpenPath,
		OnBeforeReplace: func() func() {
			release := workspace.HoldSimulatorsForWorkspaceReplace(simSvc)
			mqttSvc.CloseAll()
			return release
		},
		OnUpdated: func(ov workspace.BackupOverview) {
			_ = backupUpdatedEvent.Broadcast(ov)
		},
	})
	cloudSvc := workspace.NewCloudSync(backupSvc, dataDir, func(ev workspace.CloudSyncEvent) {
		_ = cloudSyncEvent.Broadcast(ev)
	})
	backupSvc.StartScheduler()
	defer cloudSvc.Close()
	defer backupSvc.Close()

	connSvc := workspace.NewConnectionsWithSimulator(db, simSvc)
	connSvc.SetRuntime(mqttSvc)

	subSvc := workspace.NewSubscriptions(db)
	subSvc.SetRuntime(mqttSvc)

	tplSvc := workspace.NewTemplates(db)

	var sysSvc *workspace.System
	var updaterSvc *workspace.Updater

	sysSvc = workspace.NewSystemWithDevTools(db, resolveAppVersion(), &devModeEnabled, &workspace.DevToolsHooks{
		DataDir:      dataDir,
		DBPath:       dbPath,
		OpenPath:     mygo.Shell.OpenPath,
		OpenExternal: mygo.Shell.OpenExternal,
		OnProxyChanged: func(cfg workspace.ProxyConfig) {
			workspace.ApplyProxyConfig(cfg, cloudSvc, updaterSvc)
		},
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
		SaveFile: func(_ context.Context, title, defaultName, extension string) (string, error) {
			exportDirMu.Lock()
			baseDir := lastExportDir
			exportDirMu.Unlock()

			if baseDir == "" {
				for _, candidate := range []mygo.PathName{mygo.PathDownloads, mygo.PathDocuments, mygo.PathHome} {
					if dir, dirErr := mygo.App.Path(candidate); dirErr == nil && dir != "" {
						baseDir = dir
						break
					}
				}
			}

			defaultPath := defaultName
			if baseDir != "" {
				defaultPath = filepath.Join(baseDir, defaultName)
			}

			var filters []mygo.FileFilter
			switch strings.ToLower(extension) {
			case "json":
				filters = []mygo.FileFilter{{Name: "JSON 文件 (*.json)", Extensions: []string{"json"}}}
			case "csv":
				filters = []mygo.FileFilter{{Name: "CSV 文件 (*.csv)", Extensions: []string{"csv"}}}
			default:
				if extension != "" {
					filters = []mygo.FileFilter{{Name: strings.ToUpper(extension), Extensions: []string{extension}}}
				}
			}

			chosen, saveErr := mygo.Dialog.Save(mygo.SaveDialogOptions{
				Parent:            currentMainWindow(),
				Title:             title,
				DefaultPath:       defaultPath,
				Filters:           filters,
				CreateDirectories: true,
			})
			if saveErr != nil {
				if errors.Is(saveErr, mygo.ErrCanceled) {
					return "", nil
				}
				return "", saveErr
			}
			if chosen != "" {
				exportDirMu.Lock()
				lastExportDir = filepath.Dir(chosen)
				exportDirMu.Unlock()
			}
			return chosen, nil
		},
		OpenFile: func(_ context.Context, title string, extensions []string) (string, error) {
			var filters []mygo.FileFilter
			if len(extensions) > 0 {
				filters = []mygo.FileFilter{{Name: "Certificate / Key", Extensions: extensions}}
			}
			paths, openErr := mygo.Dialog.Open(mygo.OpenDialogOptions{
				Parent:  currentMainWindow(),
				Title:   title,
				Filters: filters,
			})
			if openErr != nil {
				if errors.Is(openErr, mygo.ErrCanceled) {
					return "", nil
				}
				return "", openErr
			}
			if len(paths) == 0 {
				return "", nil
			}
			return paths[0], nil
		},
		SetAppIcon: applyNativeAppIcon,
	})

	updaterSvc = workspace.NewUpdater(githubRepo, appVersion, &workspace.UpdaterHooks{
		CurrentVersion: resolveAppVersion,
		NativeEnabled:  mygo.Updater.Enabled,
		NativeCheck: func(ctx context.Context) (workspace.NativeUpdateHandle, error) {
			up, err := mygo.Updater.Check(ctx)
			if err != nil || up == nil {
				return nil, err
			}
			return mygoNativeUpdateAdapter{up: up}, nil
		},
		Relaunch: func() {
			mygo.App.Relaunch()
		},
		OpenExternal: mygo.Shell.OpenExternal,
		OnProgress: func(ev workspace.UpdateProgressEvent) {
			_ = updateProgressEvent.Broadcast(ev)
		},
	})

	if initialProxy, proxyErr := sysSvc.GetProxyConfig(context.Background()); proxyErr == nil {
		workspace.ApplyProxyConfig(initialProxy, cloudSvc, updaterSvc)
	}

	mygo.Bind(connSvc)
	mygo.Bind(subSvc)
	mygo.Bind(tplSvc)
	mygo.Bind(mqttSvc)
	mygo.Bind(simSvc)
	mygo.Bind(backupSvc)
	mygo.Bind(cloudSvc)
	mygo.Bind(sysSvc)
	mygo.Bind(updaterSvc)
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

	if pngBytes, err := workspace.RenderAppIconPNG("default", 256); err == nil {
		_ = win.SetIcon(pngBytes)
		_ = mygo.App.Dock.SetIcon(pngBytes)
	}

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
