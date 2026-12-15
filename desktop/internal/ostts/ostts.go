package ostts

import (
	"encoding/binary"
	"errors"
)

// ErrUnsupported is returned on platforms where native gateway TTS is not implemented.
var ErrUnsupported = errors.New("native OS TTS is not supported on this platform")

// Voice describes a system or Speech Synthesis Provider voice available on the gateway host.
type Voice struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Lang     string `json:"lang"`
	Quality  string `json:"quality,omitempty"`
	Provider bool   `json:"provider,omitempty"`
}

// Audio quality presets for gateway TTS synthesis.
const (
	QualityLow      = "low"      // AAC 24 kbps (M4A, smallest size)
	QualityMedium   = "medium"   // AAC 48 kbps (M4A, balanced)
	QualityHigh     = "high"     // AAC 64 kbps (M4A, high speech clarity)
	QualityLossless = "lossless" // Uncompressed native-rate 16-bit PCM WAV
)

// NormalizeQuality returns a valid quality preset name, defaulting to QualityHigh.
func NormalizeQuality(q string) string {
	switch q {
	case QualityLow, QualityMedium, QualityHigh, QualityLossless:
		return q
	default:
		return QualityHigh
	}
}

// SynthesizedAudio holds the encoded audio bytes and its HTTP Content-Type.
type SynthesizedAudio struct {
	Data        []byte
	ContentType string
}

// SpeakOptions configures native synthesis parameters.
type SpeakOptions struct {
	VoiceID string  `json:"voice"`
	Lang    string  `json:"lang"`
	Rate    float64 `json:"rate"`    // UI multiplier 0.5..2.0 (default 1.0)
	Pitch   float64 `json:"pitch"`   // 0.5..2.0 (default 1.0)
	Volume  float64 `json:"volume"`  // 0.0..1.0 (default 1.0)
	Quality string  `json:"quality"` // low | medium | high | lossless
}

// EncodeWAV wraps signed 16-bit little-endian interleaved PCM data in a standard RIFF/WAVE header.
func EncodeWAV(pcm16 []byte, sampleRate int, channels int) []byte {
	if sampleRate <= 0 {
		sampleRate = 22050
	}
	if channels <= 0 {
		channels = 1
	}
	const bitsPerSample = 16
	blockAlign := channels * (bitsPerSample / 8)
	byteRate := sampleRate * blockAlign
	dataSize := len(pcm16)

	out := make([]byte, 44+dataSize)
	copy(out[0:4], "RIFF")
	binary.LittleEndian.PutUint32(out[4:8], uint32(36+dataSize))
	copy(out[8:12], "WAVE")
	copy(out[12:16], "fmt ")
	binary.LittleEndian.PutUint32(out[16:20], 16) // PCM fmt chunk size
	binary.LittleEndian.PutUint16(out[20:22], 1)  // PCM format = 1
	binary.LittleEndian.PutUint16(out[22:24], uint16(channels))
	binary.LittleEndian.PutUint32(out[24:28], uint32(sampleRate))
	binary.LittleEndian.PutUint32(out[28:32], uint32(byteRate))
	binary.LittleEndian.PutUint16(out[32:34], uint16(blockAlign))
	binary.LittleEndian.PutUint16(out[34:36], bitsPerSample)
	copy(out[36:40], "data")
	binary.LittleEndian.PutUint32(out[40:44], uint32(dataSize))
	copy(out[44:], pcm16)
	return out
}

// TrimWAVSilence trims excessive leading and trailing silence from a 16-bit PCM WAV,
// keeping at most maxLeadMs of leading silence and maxTrailMs of trailing silence,
// with a short fade-out to avoid clicks. Returns the original wav unchanged if parsing fails.
func TrimWAVSilence(wav []byte, maxLeadMs int, maxTrailMs int, threshold int16) []byte {
	if len(wav) < 44 || string(wav[0:4]) != "RIFF" || string(wav[8:12]) != "WAVE" {
		return wav
	}
	var sampleRate, channels, bitsPerSample int
	dataOff := -1
	dataLen := 0

	pos := 12
	for pos+8 <= len(wav) {
		id := string(wav[pos : pos+4])
		size := int(binary.LittleEndian.Uint32(wav[pos+4 : pos+8]))
		chunkStart := pos + 8
		if chunkStart+size > len(wav) {
			break
		}
		if id == "fmt " && size >= 16 {
			audioFmt := binary.LittleEndian.Uint16(wav[chunkStart : chunkStart+2])
			if audioFmt != 1 {
				return wav // not linear PCM
			}
			channels = int(binary.LittleEndian.Uint16(wav[chunkStart+2 : chunkStart+4]))
			sampleRate = int(binary.LittleEndian.Uint32(wav[chunkStart+4 : chunkStart+8]))
			bitsPerSample = int(binary.LittleEndian.Uint16(wav[chunkStart+14 : chunkStart+16]))
		} else if id == "data" {
			dataOff = chunkStart
			dataLen = size
			break
		}
		pos = chunkStart + size
		if size%2 == 1 {
			pos++
		}
	}

	if dataOff < 0 || bitsPerSample != 16 || channels <= 0 || sampleRate <= 0 {
		return wav
	}
	frameBytes := channels * 2
	totalFrames := dataLen / frameBytes
	if totalFrames <= 0 {
		return wav
	}

	thr := int32(threshold)
	if thr <= 0 {
		thr = 250
	}

	frameLoud := func(f int) bool {
		base := dataOff + f*frameBytes
		for c := 0; c < channels; c++ {
			v := int32(int16(binary.LittleEndian.Uint16(wav[base+c*2 : base+c*2+2])))
			if v < 0 {
				v = -v
			}
			if v >= thr {
				return true
			}
		}
		return false
	}

	first := 0
	for first < totalFrames && !frameLoud(first) {
		first++
	}
	if first >= totalFrames {
		return wav // entirely silent
	}

	last := totalFrames - 1
	for last > first && !frameLoud(last) {
		last--
	}

	leadPad := (sampleRate * maxLeadMs) / 1000
	trailPad := (sampleRate * maxTrailMs) / 1000
	startFrame := first - leadPad
	if startFrame < 0 {
		startFrame = 0
	}
	endFrame := last + trailPad
	if endFrame >= totalFrames {
		endFrame = totalFrames - 1
	}

	if startFrame == 0 && endFrame == totalFrames-1 {
		return wav
	}

	trimmedFrames := endFrame - startFrame + 1
	trimmedPCM := make([]byte, trimmedFrames*frameBytes)
	copy(trimmedPCM, wav[dataOff+startFrame*frameBytes:dataOff+(endFrame+1)*frameBytes])

	// Apply a gentle 8ms fade-out at the trimmed tail to prevent any click.
	fadeFrames := (sampleRate * 8) / 1000
	if fadeFrames > trimmedFrames {
		fadeFrames = trimmedFrames
	}
	if fadeFrames > 1 && endFrame < totalFrames-1 {
		for i := 0; i < fadeFrames; i++ {
			f := trimmedFrames - fadeFrames + i
			gain := float64(fadeFrames-1-i) / float64(fadeFrames-1)
			base := f * frameBytes
			for c := 0; c < channels; c++ {
				s := int16(binary.LittleEndian.Uint16(trimmedPCM[base+c*2 : base+c*2+2]))
				scaled := int16(float64(s) * gain)
				binary.LittleEndian.PutUint16(trimmedPCM[base+c*2:base+c*2+2], uint16(scaled))
			}
		}
	}

	return EncodeWAV(trimmedPCM, sampleRate, channels)
}
