package ostts

import (
	"bytes"
	"context"
	"strings"
	"testing"
)

func TestEncodeWAVHeader(t *testing.T) {
	pcm := make([]byte, 100)
	wav := EncodeWAV(pcm, 24000, 1)
	if len(wav) != 144 {
		t.Fatalf("expected 144 bytes, got %d", len(wav))
	}
	if !bytes.Equal(wav[0:4], []byte("RIFF")) || !bytes.Equal(wav[8:12], []byte("WAVE")) {
		t.Fatalf("invalid WAV header")
	}
}

func TestTrimWAVSilence(t *testing.T) {
	// 1000Hz mono: 500ms silence + 100ms loud tone + 600ms silence = 1200 frames
	const sr = 1000
	pcm := make([]byte, 1200*2)
	for f := 500; f < 600; f++ {
		// loud sample = 4000
		pcm[f*2] = byte(4000 & 0xff)
		pcm[f*2+1] = byte((4000 >> 8) & 0xff)
	}
	wav := EncodeWAV(pcm, sr, 1)
	trimmed := TrimWAVSilence(wav, 15, 80, 250)
	// Expected frames: 15 (lead) + 100 (tone) + 80 (trail) = 195 frames = 390 bytes + 44 header = 434 bytes
	if len(trimmed) != 44+195*2 {
		t.Fatalf("expected trimmed wav len=%d, got %d", 44+195*2, len(trimmed))
	}
}

func TestDarwinListVoicesAndSynthesize(t *testing.T) {
	if !Supported() {
		t.Skip("native OS TTS not supported on this platform")
	}
	voices, err := ListVoices()
	if err != nil {
		t.Fatalf("ListVoices failed: %v", err)
	}
	if len(voices) == 0 {
		t.Fatalf("expected at least one macOS voice")
	}
	koCount := 0
	providerCount := 0
	for _, v := range voices {
		if strings.HasPrefix(strings.ToLower(v.Lang), "ko") {
			koCount++
			t.Logf("KO voice: name=%q id=%q quality=%s provider=%v", v.Name, v.ID, v.Quality, v.Provider)
		}
		if v.Provider {
			providerCount++
		}
	}
	t.Logf("total voices=%d, ko=%d, providers=%d", len(voices), koCount, providerCount)

	wav, err := SynthesizeWAV(context.Background(), "안녕하세요 테스트입니다.", SpeakOptions{
		Lang: "ko-KR",
		Rate: 1.0,
	})
	if err != nil {
		t.Fatalf("SynthesizeWAV failed: %v", err)
	}
	if len(wav) <= 44 || !bytes.Equal(wav[0:4], []byte("RIFF")) {
		t.Fatalf("unexpected wav output len=%d", len(wav))
	}
	t.Logf("synthesized default WAV bytes=%d", len(wav))

	// Also verify synthesis with the first installed 3rd-party Speech Synthesis Provider voice if present.
	for _, v := range voices {
		if v.Provider && strings.HasPrefix(strings.ToLower(v.Lang), "ko") {
			pwav, err := SynthesizeWAV(context.Background(), "반갑습니다.", SpeakOptions{
				VoiceID: v.ID,
				Lang:    v.Lang,
				Rate:    1.0,
			})
			if err != nil {
				t.Fatalf("SynthesizeWAV with provider voice %q (%s) failed: %v", v.Name, v.ID, err)
			}
			if len(pwav) <= 44 || !bytes.Equal(pwav[0:4], []byte("RIFF")) {
				t.Fatalf("unexpected provider wav output len=%d", len(pwav))
			}
			t.Logf("synthesized provider voice %q WAV bytes=%d", v.Name, len(pwav))
			break
		}
	}
}
