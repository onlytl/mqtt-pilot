package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo/netproxy"
)

// UpdateInfo describes the running version, latest published release, and install mode.
type UpdateInfo struct {
	CurrentVersion string `json:"currentVersion"`
	LatestVersion  string `json:"latestVersion"`
	Available      bool   `json:"available"`
	CanSelfUpdate  bool   `json:"canSelfUpdate"`
	ReleaseNotes   string `json:"releaseNotes"`
	PublishedAt    string `json:"publishedAt"`
	ReleaseURL     string `json:"releaseUrl"`
	DownloadURL    string `json:"downloadUrl"`
	AssetName      string `json:"assetName"`
	Source         string `json:"source"`
}

// UpdateProgressEvent reports self-update download/install stages to the frontend.
type UpdateProgressEvent struct {
	Stage      string `json:"stage"`
	Downloaded int64  `json:"downloaded"`
	Total      int64  `json:"total"`
	Percent    int    `json:"percent"`
	Error      string `json:"error,omitempty"`
}

// NativeUpdateHandle wraps a signed native MyGo update ready to install.
type NativeUpdateHandle interface {
	Version() string
	Notes() string
	Date() time.Time
	Install(ctx context.Context, onProgress func(downloaded, total int64)) error
}

// UpdaterHooks bridges MyGo's native updater and shell helpers cleanly for testing.
type UpdaterHooks struct {
	CurrentVersion func() string
	NativeEnabled  func() bool
	NativeCheck    func(ctx context.Context) (NativeUpdateHandle, error)
	Relaunch       func()
	OpenExternal   func(url string) error
	OnProgress     func(UpdateProgressEvent)
	HTTPClient     *http.Client
	GitHubAPIBase  string
	GOOS           string
	GOARCH         string
}

type ghReleaseAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

type ghReleaseResponse struct {
	TagName     string           `json:"tag_name"`
	Name        string           `json:"name"`
	Body        string           `json:"body"`
	HTMLURL     string           `json:"html_url"`
	PublishedAt string           `json:"published_at"`
	Draft       bool             `json:"draft"`
	Prerelease  bool             `json:"prerelease"`
	Assets      []ghReleaseAsset `json:"assets"`
}

// Updater checks GitHub Releases / MyGo signed manifests and installs or opens updates.
type Updater struct {
	repo            string
	fallbackVersion string
	hooks           UpdaterHooks
	httpClient      *http.Client
	apiBase         string
	goos            string
	goarch          string

	mu            sync.Mutex
	pendingNative NativeUpdateHandle
	lastInfo      *UpdateInfo
}

// NewUpdater constructs an app update service targeting repo (e.g. "onlytl/mqtt-pilot").
func NewUpdater(repo, fallbackVersion string, hooks *UpdaterHooks) *Updater {
	var h UpdaterHooks
	if hooks != nil {
		h = *hooks
	}
	client := h.HTTPClient
	if client == nil {
		client = &http.Client{
			Transport: netproxy.Transport().Clone(),
			Timeout:   15 * time.Second,
		}
	}
	apiBase := strings.TrimRight(strings.TrimSpace(h.GitHubAPIBase), "/")
	if apiBase == "" {
		apiBase = "https://api.github.com"
	}
	goos := strings.TrimSpace(h.GOOS)
	if goos == "" {
		goos = runtime.GOOS
	}
	goarch := strings.TrimSpace(h.GOARCH)
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	return &Updater{
		repo:            strings.TrimSpace(repo),
		fallbackVersion: normalizeSemverLabel(fallbackVersion),
		hooks:           h,
		httpClient:      client,
		apiBase:         apiBase,
		goos:            goos,
		goarch:          goarch,
	}
}

// setHTTPClient replaces the outbound HTTP client used for GitHub update checks (unexported so mygo.Bind ignores it).
func (u *Updater) setHTTPClient(client *http.Client) {
	if client == nil {
		return
	}
	u.mu.Lock()
	u.httpClient = client
	u.mu.Unlock()
}

func (u *Updater) currentHTTPClient() *http.Client {
	u.mu.Lock()
	client := u.httpClient
	u.mu.Unlock()
	return client
}

// CurrentVersion returns the running application version without a leading "v".
func (u *Updater) CurrentVersion(_ context.Context) string {
	return u.currentVersion()
}

func (u *Updater) currentVersion() string {
	if u.hooks.CurrentVersion != nil {
		if v := normalizeSemverLabel(u.hooks.CurrentVersion()); v != "" {
			return v
		}
	}
	if u.fallbackVersion != "" {
		return u.fallbackVersion
	}
	return "0.1.0"
}

// Check inspects the native signed MyGo update feed when enabled, or falls back to GitHub Releases.
func (u *Updater) Check(ctx context.Context) (UpdateInfo, error) {
	current := u.currentVersion()
	if u.hooks.NativeEnabled != nil && u.hooks.NativeEnabled() && u.hooks.NativeCheck != nil {
		handle, err := u.hooks.NativeCheck(ctx)
		if err == nil {
			if handle == nil {
				u.mu.Lock()
				u.pendingNative = nil
				info := UpdateInfo{
					CurrentVersion: current,
					LatestVersion:  current,
					Available:      false,
					CanSelfUpdate:  true,
					ReleaseURL:     u.releaseTagURL(current),
					Source:         "mygo",
				}
				u.lastInfo = &info
				u.mu.Unlock()
				return info, nil
			}
			latest := normalizeSemverLabel(handle.Version())
			publishedAt := ""
			if !handle.Date().IsZero() {
				publishedAt = handle.Date().UTC().Format(time.RFC3339)
			}
			info := UpdateInfo{
				CurrentVersion: current,
				LatestVersion:  latest,
				Available:      CompareSemver(latest, current) > 0,
				CanSelfUpdate:  true,
				ReleaseNotes:   strings.TrimSpace(handle.Notes()),
				PublishedAt:    publishedAt,
				ReleaseURL:     u.releaseTagURL(latest),
				Source:         "mygo",
			}
			u.mu.Lock()
			if info.Available {
				u.pendingNative = handle
			} else {
				u.pendingNative = nil
			}
			u.lastInfo = &info
			u.mu.Unlock()
			return info, nil
		}
	}

	return u.checkGitHubRelease(ctx, current)
}

func (u *Updater) checkGitHubRelease(ctx context.Context, current string) (UpdateInfo, error) {
	if u.repo == "" {
		return UpdateInfo{
			CurrentVersion: current,
			LatestVersion:  current,
			Source:         "github",
		}, errors.New("未配置 GitHub 更新仓库")
	}

	reqURL := fmt.Sprintf("%s/repos/%s/releases/latest", u.apiBase, u.repo)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return UpdateInfo{}, fmt.Errorf("build update check request: %w", err)
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "mqtt-pilot/"+current)

	resp, err := u.currentHTTPClient().Do(req)
	if err != nil {
		return UpdateInfo{}, fmt.Errorf("检查更新失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		info := UpdateInfo{
			CurrentVersion: current,
			LatestVersion:  current,
			Available:      false,
			CanSelfUpdate:  false,
			ReleaseURL:     fmt.Sprintf("https://github.com/%s/releases", u.repo),
			Source:         "github",
		}
		u.mu.Lock()
		u.pendingNative = nil
		u.lastInfo = &info
		u.mu.Unlock()
		return info, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return UpdateInfo{}, fmt.Errorf("检查更新失败: HTTP %d", resp.StatusCode)
	}

	var rel ghReleaseResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&rel); err != nil {
		return UpdateInfo{}, fmt.Errorf("解析更新信息失败: %w", err)
	}

	latest := normalizeSemverLabel(rel.TagName)
	if latest == "" {
		latest = current
	}
	assetName, downloadURL := selectPlatformAsset(rel.Assets, u.goos, u.goarch)
	releaseURL := strings.TrimSpace(rel.HTMLURL)
	if releaseURL == "" {
		releaseURL = u.releaseTagURL(latest)
	}
	available := !rel.Draft && !rel.Prerelease && CompareSemver(latest, current) > 0

	info := UpdateInfo{
		CurrentVersion: current,
		LatestVersion:  latest,
		Available:      available,
		CanSelfUpdate:  false,
		ReleaseNotes:   strings.TrimSpace(rel.Body),
		PublishedAt:    strings.TrimSpace(rel.PublishedAt),
		ReleaseURL:     releaseURL,
		DownloadURL:    downloadURL,
		AssetName:      assetName,
		Source:         "github",
	}
	u.mu.Lock()
	u.pendingNative = nil
	u.lastInfo = &info
	u.mu.Unlock()
	return info, nil
}

// Install installs the pending signed native update and relaunches, or opens the installer download URL.
func (u *Updater) Install(ctx context.Context) error {
	u.mu.Lock()
	native := u.pendingNative
	last := u.lastInfo
	u.mu.Unlock()

	if native != nil {
		u.emitProgress(UpdateProgressEvent{Stage: "downloading", Percent: 0})
		var lastPercent = -1
		var lastBytes int64
		err := native.Install(ctx, func(downloaded, total int64) {
			pct := 0
			if total > 0 {
				pct = int((downloaded * 100) / total)
				if pct > 100 {
					pct = 100
				}
			}
			if pct != lastPercent || downloaded-lastBytes >= 128*1024 || (total > 0 && downloaded >= total) {
				lastPercent = pct
				lastBytes = downloaded
				u.emitProgress(UpdateProgressEvent{
					Stage:      "downloading",
					Downloaded: downloaded,
					Total:      total,
					Percent:    pct,
				})
			}
		})
		if err != nil {
			u.emitProgress(UpdateProgressEvent{Stage: "error", Error: err.Error()})
			return err
		}

		u.mu.Lock()
		u.pendingNative = nil
		u.mu.Unlock()

		u.emitProgress(UpdateProgressEvent{Stage: "restarting", Percent: 100})
		if u.hooks.Relaunch != nil {
			relaunch := u.hooks.Relaunch
			go func() {
				time.Sleep(250 * time.Millisecond)
				relaunch()
			}()
		}
		return nil
	}

	target := ""
	if last != nil {
		if strings.TrimSpace(last.DownloadURL) != "" {
			target = strings.TrimSpace(last.DownloadURL)
		} else if strings.TrimSpace(last.ReleaseURL) != "" {
			target = strings.TrimSpace(last.ReleaseURL)
		}
	}
	if target == "" && u.repo != "" {
		target = fmt.Sprintf("https://github.com/%s/releases/latest", u.repo)
	}
	if target == "" {
		return errors.New("未找到可用的更新下载地址")
	}
	return u.OpenURL(ctx, target)
}

// OpenURL validates and opens an HTTPS release or download URL in the user's system browser.
func (u *Updater) OpenURL(_ context.Context, rawURL string) error {
	trimmed := strings.TrimSpace(rawURL)
	parsed, err := url.Parse(trimmed)
	if err != nil || strings.ToLower(parsed.Scheme) != "https" || parsed.Host == "" {
		return errors.New("仅支持打开安全的 HTTPS 链接")
	}
	if u.hooks.OpenExternal == nil {
		return errors.New("当前环境不支持打开外部链接")
	}
	return u.hooks.OpenExternal(trimmed)
}

func (u *Updater) emitProgress(ev UpdateProgressEvent) {
	if u.hooks.OnProgress != nil {
		u.hooks.OnProgress(ev)
	}
}

func (u *Updater) releaseTagURL(version string) string {
	if u.repo == "" {
		return ""
	}
	v := normalizeSemverLabel(version)
	if v == "" {
		return fmt.Sprintf("https://github.com/%s/releases", u.repo)
	}
	return fmt.Sprintf("https://github.com/%s/releases/tag/v%s", u.repo, v)
}

func normalizeSemverLabel(raw string) string {
	return strings.TrimPrefix(strings.TrimSpace(raw), "v")
}

// CompareSemver compares two semantic version strings (a > b => 1, a == b => 0, a < b => -1).
func CompareSemver(a, b string) int {
	pa := parseSemverParts(a)
	pb := parseSemverParts(b)
	for i := range 3 {
		if pa.nums[i] > pb.nums[i] {
			return 1
		}
		if pa.nums[i] < pb.nums[i] {
			return -1
		}
	}
	if pa.pre == "" && pb.pre == "" {
		return 0
	}
	if pa.pre == "" {
		return 1
	}
	if pb.pre == "" {
		return -1
	}
	return comparePrerelease(pa.pre, pb.pre)
}

type semverParts struct {
	nums [3]int
	pre  string
}

func parseSemverParts(raw string) semverParts {
	s := normalizeSemverLabel(raw)
	if idx := strings.IndexByte(s, '+'); idx >= 0 {
		s = s[:idx]
	}
	pre := ""
	if idx := strings.IndexByte(s, '-'); idx >= 0 {
		pre = s[idx+1:]
		s = s[:idx]
	}
	segs := strings.Split(s, ".")
	var nums [3]int
	for i := 0; i < 3 && i < len(segs); i++ {
		if n, err := strconv.Atoi(strings.TrimSpace(segs[i])); err == nil && n >= 0 {
			nums[i] = n
		}
	}
	return semverParts{nums: nums, pre: pre}
}

func comparePrerelease(a, b string) int {
	pa := strings.Split(a, ".")
	pb := strings.Split(b, ".")
	n := max(len(pa), len(pb))
	for i := range n {
		if i >= len(pa) {
			return -1
		}
		if i >= len(pb) {
			return 1
		}
		na, erra := strconv.Atoi(pa[i])
		nb, errb := strconv.Atoi(pb[i])
		switch {
		case erra == nil && errb == nil:
			if na != nb {
				if na > nb {
					return 1
				}
				return -1
			}
		case erra == nil && errb != nil:
			return -1
		case erra != nil && errb == nil:
			return 1
		default:
			if pa[i] != pb[i] {
				if pa[i] > pb[i] {
					return 1
				}
				return -1
			}
		}
	}
	return 0
}

func selectPlatformAsset(assets []ghReleaseAsset, goos, goarch string) (string, string) {
	if len(assets) == 0 {
		return "", ""
	}
	archTokens := []string{strings.ToLower(goarch)}
	switch strings.ToLower(goarch) {
	case "amd64":
		archTokens = []string{"amd64", "x86_64", "x64"}
	case "arm64":
		archTokens = []string{"arm64", "aarch64"}
	}
	matchesArch := func(name string) bool {
		for _, tok := range archTokens {
			if strings.Contains(name, tok) {
				return true
			}
		}
		return false
	}

	bestScore := -1
	var best ghReleaseAsset
	for _, asset := range assets {
		lower := strings.ToLower(asset.Name)
		if strings.HasSuffix(lower, ".json") || strings.HasSuffix(lower, ".delta") || strings.HasSuffix(lower, ".txt") {
			continue
		}
		score := 0
		switch strings.ToLower(goos) {
		case "windows":
			if !strings.Contains(lower, "windows") && !strings.HasSuffix(lower, ".exe") && !strings.HasSuffix(lower, ".zip") {
				continue
			}
			if strings.Contains(lower, "setup") && strings.HasSuffix(lower, ".exe") && matchesArch(lower) {
				score = 100
			} else if strings.HasSuffix(lower, ".exe") && matchesArch(lower) {
				score = 80
			} else if strings.Contains(lower, "windows") && strings.HasSuffix(lower, ".zip") && matchesArch(lower) {
				score = 70
			} else if strings.HasSuffix(lower, ".exe") {
				score = 40
			}
		case "darwin":
			if !strings.HasSuffix(lower, ".dmg") {
				continue
			}
			if matchesArch(lower) {
				score = 100
			} else if !strings.Contains(lower, "arm64") && !strings.Contains(lower, "amd64") && !strings.Contains(lower, "x64") {
				score = 90 // universal dmg
			} else {
				score = 40
			}
		case "linux":
			if strings.HasSuffix(lower, ".appimage") && matchesArch(lower) {
				score = 100
			} else if strings.HasSuffix(lower, ".deb") && matchesArch(lower) {
				score = 85
			} else if strings.HasSuffix(lower, ".tar.gz") && strings.Contains(lower, "linux") && matchesArch(lower) {
				score = 70
			} else if strings.HasSuffix(lower, ".rpm") && (matchesArch(lower) || (goarch == "amd64" && strings.Contains(lower, "x86_64"))) {
				score = 60
			} else if strings.HasSuffix(lower, ".appimage") {
				score = 40
			}
		}
		if score > bestScore {
			bestScore = score
			best = asset
		}
	}
	if bestScore <= 0 {
		return "", ""
	}
	return best.Name, best.BrowserDownloadURL
}
