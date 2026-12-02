package pwa

import (
	"embed"
	"net/http"
	"path"
	"strings"
)

//go:embed index.html app.js style.css manifest.webmanifest sw.js icon-192.png icon-512.png
var assets embed.FS

type assetMeta struct {
	file         string
	contentType  string
	cacheControl string
}

var routeMap = map[string]assetMeta{
	"":                     {file: "index.html", contentType: "text/html; charset=utf-8", cacheControl: "no-cache"},
	"index.html":           {file: "index.html", contentType: "text/html; charset=utf-8", cacheControl: "no-cache"},
	"app.js":               {file: "app.js", contentType: "application/javascript; charset=utf-8", cacheControl: "no-cache"},
	"style.css":            {file: "style.css", contentType: "text/css; charset=utf-8", cacheControl: "no-cache"},
	"manifest.webmanifest": {file: "manifest.webmanifest", contentType: "application/manifest+json", cacheControl: "no-cache"},
	"sw.js":                {file: "sw.js", contentType: "application/javascript; charset=utf-8", cacheControl: "no-cache"},
	"icon-192.png":         {file: "icon-192.png", contentType: "image/png", cacheControl: "public, max-age=86400"},
	"icon-512.png":         {file: "icon-512.png", contentType: "image/png", cacheControl: "public, max-age=86400"},
}

// Handler serves the embedded PWA static assets at `/` and `/pwa/*`.
func Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}

		cleanPath := path.Clean("/" + r.URL.Path)
		rel := strings.TrimPrefix(cleanPath, "/")
		if rel == "pwa" {
			rel = ""
		} else if strings.HasPrefix(rel, "pwa/") {
			rel = strings.TrimPrefix(rel, "pwa/")
		}

		meta, ok := routeMap[rel]
		if !ok {
			http.NotFound(w, r)
			return
		}

		data, err := assets.ReadFile(meta.file)
		if err != nil {
			http.NotFound(w, r)
			return
		}

		w.Header().Set("Content-Type", meta.contentType)
		w.Header().Set("Cache-Control", meta.cacheControl)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.WriteHeader(http.StatusOK)
		if r.Method != http.MethodHead {
			_, _ = w.Write(data)
		}
	})
}
