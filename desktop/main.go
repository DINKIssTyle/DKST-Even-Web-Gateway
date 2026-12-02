package main

import (
	"context"
	"embed"
	"log"
	"runtime"

	appmenu "dkst-even-web-gateway/internal/menu"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
)

//go:embed all:frontend
var assets embed.FS

//go:embed build/darwin/trayicon.png
var trayIconDarwinPNG []byte

//go:embed build/linux/trayicon.png
var trayIconLinuxPNG []byte

//go:embed build/windows/trayicon.ico
var trayIconWindowsICO []byte

func selectTrayIcon() []byte {
	switch runtime.GOOS {
	case "darwin":
		return trayIconDarwinPNG
	case "windows":
		return trayIconWindowsICO
	default:
		return trayIconLinuxPNG
	}
}

func main() {
	app := NewApp(selectTrayIcon())

	err := wails.Run(&options.App{
		Title:     appmenu.AppName,
		Width:     1120,
		Height:    760,
		MinWidth:  900,
		MinHeight: 620,
		Menu:      appmenu.NewAppMenu(),
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		BackgroundColour:  &options.RGBA{R: 238, G: 238, B: 238, A: 1},
		HideWindowOnClose: false,
		OnStartup:         app.startup,
		OnBeforeClose: func(ctx context.Context) (prevent bool) {
			if app.IsQuitting() {
				return false
			}
			app.HideToTray()
			return true
		},
		OnShutdown: app.shutdown,
		Bind: []any{
			app,
		},
		Mac: &mac.Options{
			About: appmenu.AboutInfo(),
		},
	})
	if err != nil {
		log.Fatal(err)
	}
}
