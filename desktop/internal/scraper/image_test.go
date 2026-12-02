package scraper

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

func TestDownscaleImageRespectsMaxBounds(t *testing.T) {
	// Build a large 1200x800 PNG
	src := image.NewRGBA(image.Rect(0, 0, 1200, 800))
	for y := 0; y < 800; y++ {
		for x := 0; x < 1200; x++ {
			src.SetRGBA(x, y, color.RGBA{R: 200, G: 180, B: 160, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, src); err != nil {
		t.Fatalf("encode png: %v", err)
	}

	out, ct := DownscaleImage(buf.Bytes(), "image/png", 0, 0)
	if ct != "image/jpeg" {
		t.Fatalf("expected image/jpeg, got %q", ct)
	}
	decoded, _, err := image.Decode(bytes.NewReader(out))
	if err != nil {
		t.Fatalf("decode resized image: %v", err)
	}
	b := decoded.Bounds()
	// 1200x800 (3:2) scaled to fit 288x144 -> 216x144
	if b.Dx() > DefaultMaxImageWidth || b.Dy() > DefaultMaxImageHeight {
		t.Fatalf("resized image exceeds 288x144: %dx%d", b.Dx(), b.Dy())
	}
	if b.Dx() != 216 || b.Dy() != 144 {
		t.Fatalf("expected proportional 216x144, got %dx%d", b.Dx(), b.Dy())
	}
}
