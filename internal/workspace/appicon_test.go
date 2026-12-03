package workspace

import (
	"bytes"
	"image/color"
	"image/png"
	"testing"
)

func TestNormalizeAppIconColor(t *testing.T) {
	if got := NormalizeAppIconColor("blue"); got != "blue" {
		t.Fatalf("expected blue, got %q", got)
	}
	if got := NormalizeAppIconColor("  PURPLE "); got != "purple" {
		t.Fatalf("expected purple, got %q", got)
	}
	if got := NormalizeAppIconColor("unknown"); got != "default" {
		t.Fatalf("expected default fallback, got %q", got)
	}
	if got := NormalizeAppIconColor(""); got != "default" {
		t.Fatalf("expected default for empty input, got %q", got)
	}
}

func TestRenderAppIconPNG(t *testing.T) {
	if _, err := RenderAppIconPNG("default", 8); err == nil {
		t.Fatal("expected error for tiny size")
	}

	var prevDefault color.NRGBA
	for _, p := range appIconPalettes {
		data, err := RenderAppIconPNG(p.ID, 256)
		if err != nil {
			t.Fatalf("RenderAppIconPNG(%q) failed: %v", p.ID, err)
		}

		img, err := png.Decode(bytes.NewReader(data))
		if err != nil {
			t.Fatalf("png.Decode(%q) failed: %v", p.ID, err)
		}
		if img.Bounds().Dx() != 256 || img.Bounds().Dy() != 256 {
			t.Fatalf("unexpected bounds for %q: %v", p.ID, img.Bounds())
		}

		corner := color.NRGBAModel.Convert(img.At(0, 0)).(color.NRGBA)
		if corner.A != 0 {
			t.Fatalf("expected transparent outer corner for %q, got alpha=%d", p.ID, corner.A)
		}

		// Background sample inside rounded square between center dot and first arc (x=128, y=104).
		bgSample := color.NRGBAModel.Convert(img.At(128, 104)).(color.NRGBA)
		if bgSample.A != 255 {
			t.Fatalf("expected opaque background sample for %q, got alpha=%d", p.ID, bgSample.A)
		}

		if p.ID == "default" {
			prevDefault = bgSample
		} else if p.ID == "blue" && bgSample == prevDefault {
			t.Fatalf("expected blue background %v to differ from default %v", bgSample, prevDefault)
		}
	}
}
