//go:build windows

package workspace

import (
	"slices"
	"strings"

	"golang.org/x/sys/windows/registry"
)

func listInstalledFonts() []string {
	seen := make(map[string]struct{})
	keys := []struct {
		root registry.Key
		path string
	}{
		{registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts`},
		{registry.CURRENT_USER, `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts`},
	}

	for _, k := range keys {
		regKey, err := registry.OpenKey(k.root, k.path, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		names, err := regKey.ReadValueNames(-1)
		_ = regKey.Close()
		if err != nil {
			continue
		}
		for _, raw := range names {
			family := normalizeWindowsFontName(raw)
			if family != "" {
				seen[family] = struct{}{}
			}
		}
	}

	fonts := make([]string, 0, len(seen))
	for name := range seen {
		fonts = append(fonts, name)
	}
	slices.SortFunc(fonts, func(a, b string) int {
		return strings.Compare(strings.ToLower(a), strings.ToLower(b))
	})
	return fonts
}

func normalizeWindowsFontName(raw string) string {
	name := strings.TrimSpace(raw)
	if name == "" || strings.HasPrefix(name, "@") {
		return ""
	}
	for _, suffix := range []string{" (TrueType)", " (OpenType)", " (All res)", " (VGA res)"} {
		name = strings.TrimSuffix(name, suffix)
	}
	if idx := strings.Index(name, " & "); idx > 0 {
		name = name[:idx]
	}
	for _, weight := range []string{
		" Bold Italic",
		" Bold Oblique",
		" SemiBold Italic",
		" ExtraBold Italic",
		" ExtraLight Italic",
		" Medium Italic",
		" Light Italic",
		" Thin Italic",
		" Black Italic",
		" Bold",
		" SemiBold",
		" ExtraBold",
		" DemiBold",
		" Light",
		" ExtraLight",
		" UltraLight",
		" Medium",
		" Regular",
		" Italic",
		" Oblique",
		" Thin",
		" Black",
		" Heavy",
	} {
		name = strings.TrimSuffix(name, weight)
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return ""
	}
	return name
}
