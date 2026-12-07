package workspace

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"sync/atomic"
	"testing"
	"time"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestCompareSemver(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"0.2.0", "0.1.0", 1},
		{"v0.2.0", "0.2.0", 0},
		{"0.1.9", "0.2.0", -1},
		{"1.0.0-beta.1", "1.0.0", -1},
		{"1.0.0-beta.10", "1.0.0-beta.2", 1},
		{"0.2.0", "0.2.0-rc.1", 1},
	}
	for _, tc := range cases {
		if got := CompareSemver(tc.a, tc.b); got != tc.want {
			t.Errorf("CompareSemver(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}

func TestSelectPlatformAsset(t *testing.T) {
	assets := []ghReleaseAsset{
		{Name: "mqtt-pilot-setup-0.2.0-amd64.exe", BrowserDownloadURL: "https://example.com/win-amd64.exe"},
		{Name: "mqtt-pilot-0.2.0-windows-amd64-portable.zip", BrowserDownloadURL: "https://example.com/win-amd64.zip"},
		{Name: "mqtt-pilot-setup-0.2.0-arm64.exe", BrowserDownloadURL: "https://example.com/win-arm64.exe"},
		{Name: "mqtt-pilot-0.2.0-arm64.dmg", BrowserDownloadURL: "https://example.com/mac-arm64.dmg"},
		{Name: "mqtt-pilot-0.2.0-amd64.dmg", BrowserDownloadURL: "https://example.com/mac-amd64.dmg"},
		{Name: "mqtt-pilot-0.2.0-linux-x86_64.AppImage", BrowserDownloadURL: "https://example.com/linux-x64.AppImage"},
		{Name: "mqtt-pilot_0.2.0_amd64.deb", BrowserDownloadURL: "https://example.com/linux-amd64.deb"},
		{Name: "mqtt-pilot-0.2.0-linux-aarch64.AppImage", BrowserDownloadURL: "https://example.com/linux-arm64.AppImage"},
		{Name: "update-windows-amd64.json", BrowserDownloadURL: "https://example.com/update.json"},
	}

	tests := []struct {
		goos, goarch string
		wantName     string
	}{
		{"windows", "amd64", "mqtt-pilot-setup-0.2.0-amd64.exe"},
		{"windows", "arm64", "mqtt-pilot-setup-0.2.0-arm64.exe"},
		{"darwin", "arm64", "mqtt-pilot-0.2.0-arm64.dmg"},
		{"darwin", "amd64", "mqtt-pilot-0.2.0-amd64.dmg"},
		{"linux", "amd64", "mqtt-pilot-0.2.0-linux-x86_64.AppImage"},
		{"linux", "arm64", "mqtt-pilot-0.2.0-linux-aarch64.AppImage"},
	}
	for _, tc := range tests {
		name, url := selectPlatformAsset(assets, tc.goos, tc.goarch)
		if name != tc.wantName || url == "" {
			t.Errorf("selectPlatformAsset(%s/%s) = (%q, %q), want %q", tc.goos, tc.goarch, name, url, tc.wantName)
		}
	}
}

func TestUpdaterGitHubCheckAndOpenInstall(t *testing.T) {
	var statusCode atomic.Int32
	statusCode.Store(http.StatusOK)

	client := &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			code := int(statusCode.Load())
			var bodyBytes []byte
			if code == http.StatusOK {
				bodyBytes, _ = json.Marshal(ghReleaseResponse{
					TagName:     "v0.2.0",
					Body:        "## Highlights\n- Cross-platform builds",
					HTMLURL:     "https://github.com/onlytl/mqtt-pilot/releases/tag/v0.2.0",
					PublishedAt: "2026-12-07T12:00:00Z",
					Assets: []ghReleaseAsset{
						{Name: "mqtt-pilot-setup-0.2.0-amd64.exe", BrowserDownloadURL: "https://github.com/onlytl/mqtt-pilot/releases/download/v0.2.0/mqtt-pilot-setup-0.2.0-amd64.exe"},
					},
				})
			}
			return &http.Response{
				StatusCode: code,
				Header:     make(http.Header),
				Body:       io.NopCloser(bytes.NewReader(bodyBytes)),
				Request:    r,
			}, nil
		}),
	}

	var openedURL string
	up := NewUpdater("onlytl/mqtt-pilot", "0.1.0", &UpdaterHooks{
		GitHubAPIBase: "https://api.github.test",
		HTTPClient:    client,
		GOOS:          "windows",
		GOARCH:        "amd64",
		OpenExternal: func(u string) error {
			openedURL = u
			return nil
		},
	})

	info, err := up.Check(t.Context())
	if err != nil {
		t.Fatalf("check failed: %v", err)
	}
	if !info.Available || info.CanSelfUpdate || info.LatestVersion != "0.2.0" || info.AssetName != "mqtt-pilot-setup-0.2.0-amd64.exe" {
		t.Fatalf("unexpected update info: %+v", info)
	}

	if err := up.Install(t.Context()); err != nil {
		t.Fatalf("install (external) failed: %v", err)
	}
	if openedURL != info.DownloadURL {
		t.Fatalf("openedURL = %q, want %q", openedURL, info.DownloadURL)
	}

	// Verify 404 returns non-error up-to-date
	statusCode.Store(http.StatusNotFound)
	upToDate, err := up.Check(t.Context())
	if err != nil {
		t.Fatalf("404 should not return error: %v", err)
	}
	if upToDate.Available || upToDate.LatestVersion != "0.1.0" {
		t.Fatalf("expected up-to-date on 404, got %+v", upToDate)
	}

	// Verify 500 surfaces an error
	statusCode.Store(http.StatusInternalServerError)
	if _, err := up.Check(t.Context()); err == nil {
		t.Fatal("expected error on HTTP 500")
	}

	// Verify non-HTTPS OpenURL rejection
	if err := up.OpenURL(t.Context(), "http://insecure.example.com"); err == nil {
		t.Fatal("expected error for non-HTTPS URL")
	}
}

type mockNativeUpdate struct {
	version string
	notes   string
	date    time.Time
	install func(ctx context.Context, onProgress func(downloaded, total int64)) error
}

func (m *mockNativeUpdate) Version() string { return m.version }
func (m *mockNativeUpdate) Notes() string   { return m.notes }
func (m *mockNativeUpdate) Date() time.Time { return m.date }
func (m *mockNativeUpdate) Install(ctx context.Context, onProgress func(downloaded, total int64)) error {
	return m.install(ctx, onProgress)
}

func TestUpdaterNativeCheckAndInstallWithProgress(t *testing.T) {
	var progressStages []string
	relaunched := make(chan struct{}, 1)

	up := NewUpdater("onlytl/mqtt-pilot", "0.1.0", &UpdaterHooks{
		NativeEnabled: func() bool { return true },
		NativeCheck: func(context.Context) (NativeUpdateHandle, error) {
			return &mockNativeUpdate{
				version: "0.2.0",
				notes:   "Signed release notes",
				date:    time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC),
				install: func(_ context.Context, onProgress func(downloaded, total int64)) error {
					onProgress(512, 1024)
					onProgress(1024, 1024)
					return nil
				},
			}, nil
		},
		OnProgress: func(ev UpdateProgressEvent) {
			progressStages = append(progressStages, ev.Stage)
		},
		Relaunch: func() {
			select {
			case relaunched <- struct{}{}:
			default:
			}
		},
	})

	info, err := up.Check(t.Context())
	if err != nil {
		t.Fatalf("native check failed: %v", err)
	}
	if !info.Available || !info.CanSelfUpdate || info.Source != "mygo" || info.LatestVersion != "0.2.0" {
		t.Fatalf("unexpected native info: %+v", info)
	}

	if err := up.Install(t.Context()); err != nil {
		t.Fatalf("native install failed: %v", err)
	}
	if len(progressStages) < 3 || progressStages[len(progressStages)-1] != "restarting" {
		t.Fatalf("unexpected progress stages: %v", progressStages)
	}
	select {
	case <-relaunched:
	case <-time.After(2 * time.Second):
		t.Fatal("expected Relaunch callback to run after install")
	}
}
