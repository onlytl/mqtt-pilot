package workspace

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"strings"
)

// AppIconPalette defines the RGBA colors used to render the rounded-square Radio application icon.
type AppIconPalette struct {
	ID         string
	Background color.NRGBA
	Border     color.NRGBA
	Foreground color.NRGBA
}

var appIconPalettes = []AppIconPalette{
	{
		ID:         "default",
		Background: color.NRGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff},
		Border:     color.NRGBA{R: 0xd4, G: 0xd4, B: 0xd8, A: 0xff},
		Foreground: color.NRGBA{R: 0x18, G: 0x18, B: 0x1b, A: 0xff},
	},
	{
		ID:         "dark",
		Background: color.NRGBA{R: 0x18, G: 0x18, B: 0x1b, A: 0xff},
		Border:     color.NRGBA{R: 0x3f, G: 0x3f, B: 0x46, A: 0xff},
		Foreground: color.NRGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff},
	},
	{
		ID:         "blue",
		Background: color.NRGBA{R: 0x25, G: 0x63, B: 0xeb, A: 0xff},
		Border:     color.NRGBA{R: 0x1d, G: 0x4e, B: 0xd8, A: 0xff},
		Foreground: color.NRGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff},
	},
	{
		ID:         "teal",
		Background: color.NRGBA{R: 0x0d, G: 0x94, B: 0x88, A: 0xff},
		Border:     color.NRGBA{R: 0x0f, G: 0x76, B: 0x6e, A: 0xff},
		Foreground: color.NRGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff},
	},
	{
		ID:         "green",
		Background: color.NRGBA{R: 0x16, G: 0xa3, B: 0x4a, A: 0xff},
		Border:     color.NRGBA{R: 0x15, G: 0x80, B: 0x3d, A: 0xff},
		Foreground: color.NRGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff},
	},
	{
		ID:         "purple",
		Background: color.NRGBA{R: 0x7c, G: 0x3a, B: 0xed, A: 0xff},
		Border:     color.NRGBA{R: 0x6d, G: 0x28, B: 0xd9, A: 0xff},
		Foreground: color.NRGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff},
	},
	{
		ID:         "orange",
		Background: color.NRGBA{R: 0xea, G: 0x58, B: 0x0c, A: 0xff},
		Border:     color.NRGBA{R: 0xc2, G: 0x41, B: 0x0c, A: 0xff},
		Foreground: color.NRGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff},
	},
	{
		ID:         "red",
		Background: color.NRGBA{R: 0xe1, G: 0x1d, B: 0x48, A: 0xff},
		Border:     color.NRGBA{R: 0xbe, G: 0x12, B: 0x3c, A: 0xff},
		Foreground: color.NRGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff},
	},
	{
		ID:         "pink",
		Background: color.NRGBA{R: 0xdb, G: 0x27, B: 0x77, A: 0xff},
		Border:     color.NRGBA{R: 0xbe, G: 0x18, B: 0x5d, A: 0xff},
		Foreground: color.NRGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff},
	},
}

// NormalizeAppIconColor returns the canonical preset ID or "default" when unrecognized.
func NormalizeAppIconColor(colorID string) string {
	trimmed := strings.ToLower(strings.TrimSpace(colorID))
	for _, p := range appIconPalettes {
		if p.ID == trimmed {
			return p.ID
		}
	}
	return "default"
}

func resolveAppIconPalette(colorID string) AppIconPalette {
	id := NormalizeAppIconColor(colorID)
	for _, p := range appIconPalettes {
		if p.ID == id {
			return p
		}
	}
	return appIconPalettes[0]
}

// RenderAppIconPNG renders the rounded-square Radio icon in the given preset color and pixel size as PNG bytes.
func RenderAppIconPNG(colorID string, size int) ([]byte, error) {
	if size < 16 || size > 2048 {
		return nil, fmt.Errorf("invalid icon size %d: must be between 16 and 2048", size)
	}

	palette := resolveAppIconPalette(colorID)
	img := image.NewNRGBA(image.Rect(0, 0, size, size))

	fSize := float64(size)
	pad := fSize * 0.06
	boxSize := fSize - 2*pad
	half := boxSize * 0.5
	cx := fSize * 0.5
	cy := fSize * 0.5
	cornerRadius := boxSize * 0.22
	borderWidth := math.Max(1.0, boxSize*0.026)

	// Map Lucide 24x24 viewBox centered inside the rounded square.
	glyphScale := (boxSize * 0.58) / 24.0
	strokeHalf := 1.95 * 0.5

	for y := 0; y < size; y++ {
		py := float64(y) + 0.5
		dyPx := py - cy
		ady := math.Abs(dyPx)
		qy := ady - (half - cornerRadius)

		for x := 0; x < size; x++ {
			px := float64(x) + 0.5
			dxPx := px - cx
			adx := math.Abs(dxPx)
			qx := adx - (half - cornerRadius)

			// Signed distance to rounded rectangle (negative inside, positive outside).
			sdfBox := math.Hypot(math.Max(qx, 0), math.Max(qy, 0)) + math.Min(math.Max(qx, qy), 0) - cornerRadius
			fillAlpha := clamp01(0.5 - sdfBox)
			if fillAlpha <= 0 {
				continue
			}

			borderDist := math.Abs(sdfBox+borderWidth*0.5) - borderWidth*0.5
			borderAlpha := clamp01(0.5-borderDist) * fillAlpha

			// Lucide Radio geometry in viewBox coordinates using 4-way quadrant symmetry.
			vx := adx / glyphScale
			vy := ady / glyphScale
			distCenter := math.Hypot(vx, vy)

			dCircle := math.Abs(distCenter - 2.0)
			dInnerArc := symmetricRadioArcDist(vx, vy, distCenter, 6.0)
			dOuterArc := symmetricRadioArcDist(vx, vy, distCenter, 10.0)
			minGlyphView := math.Min(dCircle, math.Min(dInnerArc, dOuterArc))

			dGlyphPx := (minGlyphView - strokeHalf) * glyphScale
			glyphAlpha := clamp01(0.5-dGlyphPx) * fillAlpha

			// Composite fill -> border -> glyph using straight alpha over transparent canvas.
			r, g, b := float64(palette.Background.R), float64(palette.Background.G), float64(palette.Background.B)
			if borderAlpha > 0 {
				t := borderAlpha / fillAlpha
				r = r*(1-t) + float64(palette.Border.R)*t
				g = g*(1-t) + float64(palette.Border.G)*t
				b = b*(1-t) + float64(palette.Border.B)*t
			}
			if glyphAlpha > 0 {
				t := glyphAlpha / fillAlpha
				r = r*(1-t) + float64(palette.Foreground.R)*t
				g = g*(1-t) + float64(palette.Foreground.G)*t
				b = b*(1-t) + float64(palette.Foreground.B)*t
			}

			img.SetNRGBA(x, y, color.NRGBA{
				R: uint8(math.Round(r)),
				G: uint8(math.Round(g)),
				B: uint8(math.Round(b)),
				A: uint8(math.Round(fillAlpha * 255)),
			})
		}
	}

	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, fmt.Errorf("encode app icon png: %w", err)
	}
	return buf.Bytes(), nil
}

func symmetricRadioArcDist(vx, vy, distCenter, radius float64) float64 {
	// The four Lucide radio arcs occupy [-45deg, +45deg] and [135deg, 225deg],
	// which maps in the first quadrant to vy <= vx.
	if vy <= vx {
		return math.Abs(distCenter - radius)
	}
	end := radius / math.Sqrt2
	return math.Hypot(vx-end, vy-end)
}

func clamp01(v float64) float64 {
	if v <= 0 {
		return 0
	}
	if v >= 1 {
		return 1
	}
	return v
}
