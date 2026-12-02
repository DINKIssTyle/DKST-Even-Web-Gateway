package scraper

import (
	"bytes"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"math"

	_ "golang.org/x/image/webp"
)

const (
	DefaultMaxImageWidth  = 288
	DefaultMaxImageHeight = 144
	MaxAllowedImageDim    = 1200
)

// DownscaleImage decodes JPEG/PNG/GIF/WebP and downscales it proportionally to fit within
// maxW x maxH (compositing transparent pixels over black for Even glasses HUD), returning
// a lightweight JPEG. If decoding fails, it falls back safely to the original bytes.
func DownscaleImage(body []byte, contentType string, maxW, maxH int) ([]byte, string) {
	if len(body) == 0 {
		return body, contentType
	}
	if maxW <= 0 {
		maxW = DefaultMaxImageWidth
	} else if maxW > MaxAllowedImageDim {
		maxW = MaxAllowedImageDim
	}
	if maxH <= 0 {
		maxH = DefaultMaxImageHeight
	} else if maxH > MaxAllowedImageDim {
		maxH = MaxAllowedImageDim
	}

	src, _, err := image.Decode(bytes.NewReader(body))
	if err != nil {
		return body, contentType
	}

	sb := src.Bounds()
	sw, sh := sb.Dx(), sb.Dy()
	if sw <= 0 || sh <= 0 {
		return body, contentType
	}

	scale := math.Min(float64(maxW)/float64(sw), float64(maxH)/float64(sh))
	if scale > 1.0 {
		scale = 1.0
	}
	dw := int(math.Max(1, math.Round(float64(sw)*scale)))
	dh := int(math.Max(1, math.Round(float64(sh)*scale)))

	dst := areaDownscaleOverBlack(src, dw, dh)

	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 85}); err != nil {
		return body, contentType
	}
	return out.Bytes(), "image/jpeg"
}

func areaDownscaleOverBlack(src image.Image, dw, dh int) *image.RGBA {
	sb := src.Bounds()
	sw, sh := float64(sb.Dx()), float64(sb.Dy())
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))

	for y := 0; y < dh; y++ {
		sy0 := float64(y) * sh / float64(dh)
		sy1 := float64(y+1) * sh / float64(dh)
		iy0, iy1 := int(math.Floor(sy0)), int(math.Ceil(sy1))
		if iy1 <= iy0 {
			iy1 = iy0 + 1
		}
		for x := 0; x < dw; x++ {
			sx0 := float64(x) * sw / float64(dw)
			sx1 := float64(x+1) * sw / float64(dw)
			ix0, ix1 := int(math.Floor(sx0)), int(math.Ceil(sx1))
			if ix1 <= ix0 {
				ix1 = ix0 + 1
			}

			var rSum, gSum, bSum, count float64
			for sy := iy0; sy < iy1; sy++ {
				if sy < 0 || sy >= sb.Dy() {
					continue
				}
				for sx := ix0; sx < ix1; sx++ {
					if sx < 0 || sx >= sb.Dx() {
						continue
					}
					// Premultiplied RGBA() over black background naturally darkens transparent pixels to 0.
					r, g, b, _ := src.At(sb.Min.X+sx, sb.Min.Y+sy).RGBA()
					rSum += float64(r >> 8)
					gSum += float64(g >> 8)
					bSum += float64(b >> 8)
					count += 1
				}
			}
			if count == 0 {
				continue
			}
			dst.SetRGBA(x, y, color.RGBA{
				R: uint8(math.Min(255, math.Round(rSum/count))),
				G: uint8(math.Min(255, math.Round(gSum/count))),
				B: uint8(math.Min(255, math.Round(bSum/count))),
				A: 255,
			})
		}
	}
	return dst
}
