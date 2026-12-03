package server

import (
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"strings"
)

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func (s *GatewayServer) withCORSAndAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Target-Authorization")
		w.Header().Set("Access-Control-Expose-Headers", "Retry-After, X-Proxy-Cache")
		w.Header().Set("Vary", "Origin")

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}

		if strings.HasPrefix(r.URL.Path, "/api/") {
			cfg, err := s.store.GetServerConfig()
			if err == nil && strings.TrimSpace(cfg.APIToken) != "" {
				// Allow token via Authorization: Bearer <token> or ?token= (for <img> / image proxy)
				expected := strings.TrimSpace(cfg.APIToken)
				provided := ""
				authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
				if strings.HasPrefix(strings.ToLower(authHeader), "bearer ") {
					provided = strings.TrimSpace(authHeader[7:])
				}
				if provided == "" {
					provided = strings.TrimSpace(r.URL.Query().Get("token"))
				}
				if subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) != 1 {
					writeError(w, http.StatusUnauthorized, "invalid or missing API token")
					return
				}
			}

			if s.scraper != nil {
				if wokeUp := s.scraper.TouchClientActivity(); wokeUp {
					go s.scraper.TriggerDueRefreshIfActive()
				}
			}
		}

		s.emitLog(r.Method + " " + r.URL.Path)
		next.ServeHTTP(w, r)
	})
}
