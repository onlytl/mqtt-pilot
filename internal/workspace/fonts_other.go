//go:build !windows

package workspace

import (
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

func listInstalledFonts() []string {
	home, _ := os.UserHomeDir()
	dirs := []string{
		"/System/Library/Fonts",
		"/Library/Fonts",
		"/usr/share/fonts",
		"/usr/local/share/fonts",
	}
	if home != "" {
		dirs = append(dirs, filepath.Join(home, "Library", "Fonts"), filepath.Join(home, ".local", "share", "fonts"))
	}

	seen := make(map[string]struct{})
	for _, dir := range dirs {
		_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			ext := strings.ToLower(filepath.Ext(d.Name()))
			if ext != ".ttf" && ext != ".otf" && ext != ".ttc" {
				return nil
			}
			base := strings.TrimSuffix(d.Name(), filepath.Ext(d.Name()))
			if idx := strings.IndexAny(base, "-_"); idx > 0 {
				base = base[:idx]
			}
			base = strings.TrimSpace(base)
			if base != "" {
				seen[base] = struct{}{}
			}
			return nil
		})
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
