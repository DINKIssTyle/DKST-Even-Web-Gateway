package menu

import (
	"runtime"

	"dkst-even-web-gateway/internal/server"

	wailsmenu "github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
)

const (
	AppName   = "DKST Even Web Gateway"
	Copyright = "Copyright (C) 2026 DINKI'ssTyle. All rights reserved."
)

// NewAppMenu builds the native macOS menu bar with App (About/Hide/Quit),
// Edit (Undo/Redo/Cut/Copy/Paste/Select All), and Window menus.
func NewAppMenu() *wailsmenu.Menu {
	appMenu := wailsmenu.NewMenu()
	if runtime.GOOS == "darwin" {
		appMenu.Append(wailsmenu.AppMenu())
		appMenu.Append(wailsmenu.EditMenu())
		appMenu.Append(wailsmenu.WindowMenu())
	}
	return appMenu
}

// AboutInfo returns metadata shown in the macOS "About DKST Even Web Gateway" dialog.
func AboutInfo() *mac.AboutInfo {
	return &mac.AboutInfo{
		Title:   AppName,
		Message: "Desktop Web Gateway for Even Realities Glasses\n\nVersion " + server.GatewayVersion + "\n" + Copyright,
	}
}
