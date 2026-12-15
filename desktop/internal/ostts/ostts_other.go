//go:build !darwin && !windows

package ostts

import "context"

// Supported reports whether native OS TTS synthesis is available on this platform.
func Supported() bool {
	return false
}

// ListVoices returns an empty list on non-Darwin platforms.
func ListVoices() ([]Voice, error) {
	return nil, ErrUnsupported
}

// SynthesizeWAV returns ErrUnsupported on non-Darwin platforms.
func SynthesizeWAV(_ context.Context, _ string, _ SpeakOptions) ([]byte, error) {
	return nil, ErrUnsupported
}

// SynthesizeAudio returns ErrUnsupported on non-Darwin platforms.
func SynthesizeAudio(_ context.Context, _ string, _ SpeakOptions) (SynthesizedAudio, error) {
	return SynthesizedAudio{}, ErrUnsupported
}
