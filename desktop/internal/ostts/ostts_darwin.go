//go:build darwin

package ostts

/*
#include <stdlib.h>
#cgo darwin CFLAGS: -x objective-c -fobjc-arc
#cgo darwin LDFLAGS: -framework AVFoundation -framework Foundation

char *DKSTOSTTSListVoicesJSON(void);
*/
import "C"

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"sync"
	"unsafe"
)

var (
	voiceCacheMu sync.RWMutex
	voiceNameByID map[string]string
)

// Supported reports whether native OS TTS synthesis is available on this platform.
func Supported() bool {
	return true
}

// ListVoices returns all macOS AVSpeechSynthesizer voices (including Speech Synthesis Providers
// such as Phonon TTS and Enhanced/Premium voices installed on this Mac).
func ListVoices() ([]Voice, error) {
	raw := C.DKSTOSTTSListVoicesJSON()
	if raw == nil {
		return nil, errors.New("failed to query macOS voices")
	}
	defer C.free(unsafe.Pointer(raw))

	jsonStr := C.GoString(raw)
	var voices []Voice
	if err := json.Unmarshal([]byte(jsonStr), &voices); err != nil {
		return nil, err
	}

	// Sort: Korean voices first, then 3rd-party providers (e.g. Phonon), then premium/enhanced, then name.
	sort.SliceStable(voices, func(i, j int) bool {
		vi, vj := voices[i], voices[j]
		koI := strings.HasPrefix(strings.ToLower(vi.Lang), "ko")
		koJ := strings.HasPrefix(strings.ToLower(vj.Lang), "ko")
		if koI != koJ {
			return koI
		}
		if vi.Provider != vj.Provider {
			return vi.Provider
		}
		qRank := func(q string) int {
			switch q {
			case "premium":
				return 0
			case "enhanced":
				return 1
			default:
				return 2
			}
		}
		if qRank(vi.Quality) != qRank(vj.Quality) {
			return qRank(vi.Quality) < qRank(vj.Quality)
		}
		return strings.ToLower(vi.Name) < strings.ToLower(vj.Name)
	})

	nameMap := make(map[string]string, len(voices))
	for _, v := range voices {
		nameMap[v.ID] = v.Name
	}
	voiceCacheMu.Lock()
	voiceNameByID = nameMap
	voiceCacheMu.Unlock()

	return voices, nil
}

func resolveVoiceName(voiceID string) string {
	id := strings.TrimSpace(voiceID)
	if id == "" {
		return ""
	}
	voiceCacheMu.RLock()
	name, ok := voiceNameByID[id]
	voiceCacheMu.RUnlock()
	if ok && name != "" {
		return name
	}
	if _, err := ListVoices(); err == nil {
		voiceCacheMu.RLock()
		name = voiceNameByID[id]
		voiceCacheMu.RUnlock()
		if name != "" {
			return name
		}
	}
	// Fallback: treat caller-provided string as voice name directly.
	return id
}

// SynthesizeWAV synthesizes uncompressed native-rate 16-bit PCM WAV audio.
func SynthesizeWAV(ctx context.Context, text string, opts SpeakOptions) ([]byte, error) {
	opts.Quality = QualityLossless
	audio, err := SynthesizeAudio(ctx, text, opts)
	if err != nil {
		return nil, err
	}
	return audio.Data, nil
}

// SynthesizeAudio synthesizes speech using macOS native `/usr/bin/say` into native CAF
// (avoiding crude resampling noise) and encodes it with `/usr/bin/afconvert` according to
// `opts.Quality` (AAC M4A at 24/48/64 kbps or lossless native-rate 16-bit WAV).
func SynthesizeAudio(ctx context.Context, text string, opts SpeakOptions) (SynthesizedAudio, error) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return SynthesizedAudio{}, errors.New("text is required")
	}
	if err := ctx.Err(); err != nil {
		return SynthesizedAudio{}, err
	}

	tmpDir, err := os.MkdirTemp("", "dkst-ostts-*")
	if err != nil {
		return SynthesizedAudio{}, fmt.Errorf("create temp dir: %w", err)
	}
	defer os.RemoveAll(tmpDir)

	cafPath := tmpDir + "/speech.caf"

	args := make([]string, 0, 10)
	if voiceName := resolveVoiceName(opts.VoiceID); voiceName != "" {
		args = append(args, "-v", voiceName)
	}

	rate := opts.Rate
	if rate <= 0 {
		rate = 1.0
	}
	wpm := int(math.Round(185.0 * rate))
	if wpm < 90 {
		wpm = 90
	}
	if wpm > 400 {
		wpm = 400
	}
	args = append(args, "-r", strconv.Itoa(wpm))
	// Let `say` write in its native sample rate/format to avoid resampling artifacts.
	args = append(args, "--file-format=caff", "-o", cafPath, "--", trimmed)

	cmd := exec.CommandContext(ctx, "/usr/bin/say", args...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return SynthesizedAudio{}, ctx.Err()
		}
		errMsg := strings.TrimSpace(stderr.String())
		if errMsg != "" {
			return SynthesizedAudio{}, fmt.Errorf("say failed: %s", errMsg)
		}
		return SynthesizedAudio{}, fmt.Errorf("say failed: %w", err)
	}

	// Convert native CAF to native-rate 16-bit PCM WAV first so we can trim excessive
	// leading/trailing silence added by `say` (~500-600ms) without any resampling.
	wavPath := tmpDir + "/speech.wav"
	var wavConvErr bytes.Buffer
	wavCmd := exec.CommandContext(ctx, "/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16", cafPath, wavPath)
	wavCmd.Stderr = &wavConvErr
	if err := wavCmd.Run(); err != nil {
		if ctx.Err() != nil {
			return SynthesizedAudio{}, ctx.Err()
		}
		return SynthesizedAudio{}, fmt.Errorf("afconvert wav failed: %s", strings.TrimSpace(wavConvErr.String()))
	}

	rawWav, err := os.ReadFile(wavPath)
	if err != nil {
		return SynthesizedAudio{}, fmt.Errorf("read wav: %w", err)
	}
	trimmedWav := TrimWAVSilence(rawWav, 15, 80, 250)

	quality := NormalizeQuality(opts.Quality)
	if quality == QualityLossless {
		if len(trimmedWav) <= 44 {
			return SynthesizedAudio{}, errors.New("synthesizer produced empty audio")
		}
		return SynthesizedAudio{
			Data:        trimmedWav,
			ContentType: "audio/wav",
		}, nil
	}

	if err := os.WriteFile(wavPath, trimmedWav, 0o600); err != nil {
		return SynthesizedAudio{}, fmt.Errorf("write trimmed wav: %w", err)
	}

	outPath := tmpDir + "/speech.m4a"
	contentType := "audio/mp4"
	var convArgs []string
	switch quality {
	case QualityLow:
		convArgs = []string{"-f", "m4af", "-d", "aac", "-b", "24000", "-q", "127", wavPath, outPath}
	case QualityMedium:
		convArgs = []string{"-f", "m4af", "-d", "aac", "-b", "48000", "-q", "127", wavPath, outPath}
	default: // QualityHigh
		convArgs = []string{"-f", "m4af", "-d", "aac", "-b", "64000", "-q", "127", wavPath, outPath}
	}

	var convErr bytes.Buffer
	convCmd := exec.CommandContext(ctx, "/usr/bin/afconvert", convArgs...)
	convCmd.Stderr = &convErr
	if err := convCmd.Run(); err != nil {
		if ctx.Err() != nil {
			return SynthesizedAudio{}, ctx.Err()
		}
		// Fallback for voices whose native sample rate rejects the requested AAC bitrate:
		// let CoreAudio pick a compatible default AAC bitrate.
		convErr.Reset()
		fbCmd := exec.CommandContext(ctx, "/usr/bin/afconvert", "-f", "m4af", "-d", "aac", "-q", "127", wavPath, outPath)
		fbCmd.Stderr = &convErr
		if fbErr := fbCmd.Run(); fbErr != nil {
			if ctx.Err() != nil {
				return SynthesizedAudio{}, ctx.Err()
			}
			return SynthesizedAudio{}, fmt.Errorf("afconvert failed: %s", strings.TrimSpace(convErr.String()))
		}
	}

	data, err := os.ReadFile(outPath)
	if err != nil {
		return SynthesizedAudio{}, fmt.Errorf("read encoded audio: %w", err)
	}
	if len(data) <= 44 {
		return SynthesizedAudio{}, errors.New("synthesizer produced empty audio")
	}
	return SynthesizedAudio{
		Data:        data,
		ContentType: contentType,
	}, nil
}
