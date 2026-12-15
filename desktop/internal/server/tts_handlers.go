package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"dkst-even-web-gateway/internal/ostts"
)

const maxGatewayTTSTextRunes = 2000

type gatewayTTSSpeakRequest struct {
	Text    string  `json:"text"`
	Voice   string  `json:"voice"`
	Lang    string  `json:"lang"`
	Rate    float64 `json:"rate"`
	Pitch   float64 `json:"pitch"`
	Volume  float64 `json:"volume"`
	Quality string  `json:"quality"`
}

func (s *GatewayServer) handleTTSVoices(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if !ostts.Supported() {
		writeJSON(w, http.StatusOK, map[string]any{
			"supported": false,
			"voices":    []ostts.Voice{},
		})
		return
	}
	voices, err := ostts.ListVoices()
	if err != nil {
		s.emitLog("TTS voices error: " + err.Error())
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if len(voices) == 0 {
		s.emitLog("TTS voices: 0 voices found on host")
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"supported": true,
		"voices":    voices,
	})
}

func (s *GatewayServer) handleTTSSpeak(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if !ostts.Supported() {
		writeError(w, http.StatusNotImplemented, ostts.ErrUnsupported.Error())
		return
	}

	var req gatewayTTSSpeakRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := dec.Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	text := strings.TrimSpace(req.Text)
	if text == "" {
		writeError(w, http.StatusBadRequest, "text is required")
		return
	}
	if utf8.RuneCountInString(text) > maxGatewayTTSTextRunes {
		writeError(w, http.StatusBadRequest, "text too long")
		return
	}

	audio, err := ostts.SynthesizeAudio(r.Context(), text, ostts.SpeakOptions{
		VoiceID: req.Voice,
		Lang:    req.Lang,
		Rate:    req.Rate,
		Pitch:   req.Pitch,
		Volume:  req.Volume,
		Quality: req.Quality,
	})
	if err != nil {
		if errors.Is(err, ostts.ErrUnsupported) {
			writeError(w, http.StatusNotImplemented, err.Error())
			return
		}
		if r.Context().Err() != nil {
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	w.Header().Set("Content-Type", audio.ContentType)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Length", strconv.Itoa(len(audio.Data)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(audio.Data)
}
