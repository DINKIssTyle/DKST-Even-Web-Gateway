//go:build !darwin

package tray

import (
	"sync"

	"github.com/energye/systray"
)

var (
	cbMu          sync.RWMutex
	cbs           Callbacks
	iconBytes     []byte
	mServerStatus *systray.MenuItem
	mServerToggle *systray.MenuItem
	mShowWindow   *systray.MenuItem
	mQuit         *systray.MenuItem
)

var fallbackIcon = []byte{
	0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D,
	0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x10,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0xF3, 0xFF, 0x61, 0x00, 0x00, 0x00,
	0x01, 0x73, 0x52, 0x47, 0x42, 0x00, 0xAE, 0xCE, 0x1C, 0xE9, 0x00, 0x00,
	0x00, 0x44, 0x49, 0x44, 0x41, 0x54, 0x38, 0x4F, 0x63, 0x60, 0x18, 0x05,
	0xA3, 0x60, 0x14, 0x8C, 0x02, 0x08, 0x18, 0x19, 0x19, 0xFF, 0x63, 0x93,
	0x64, 0x64, 0x64, 0xFC, 0x0F, 0x00, 0xB2, 0x00, 0x00, 0x06, 0xDC, 0x01,
	0x3D, 0x4D, 0x9F, 0x2F, 0x08, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E,
	0x44, 0xAE, 0x42, 0x60, 0x82,
}

func Init(callbacks Callbacks, iconData []byte) {
	cbMu.Lock()
	cbs = callbacks
	if len(iconData) > 0 {
		iconBytes = iconData
	} else {
		iconBytes = fallbackIcon
	}
	cbMu.Unlock()

	go systray.Run(onReady, onExit)
}

func onReady() {
	cbMu.RLock()
	icon := iconBytes
	isRunning := cbs.IsServerRunning != nil && cbs.IsServerRunning()
	cbMu.RUnlock()

	systray.SetIcon(icon)
	systray.SetTitle("DKST GW")
	systray.SetTooltip(AppTitle)

	systray.SetOnClick(func(menu systray.IMenu) {
		cbMu.RLock()
		fn := cbs.OnShowWindow
		cbMu.RUnlock()
		if fn != nil {
			go fn()
		}
	})
	systray.SetOnRClick(func(menu systray.IMenu) {
		menu.ShowMenu()
	})

	labels := labelsForState(isRunning)
	mServerStatus = systray.AddMenuItem(labels.status, "Current server status")
	mServerStatus.Disable()

	mServerToggle = systray.AddMenuItem(labels.toggle, "Start or stop the gateway server")
	mServerToggle.Click(func() {
		cbMu.RLock()
		fn := cbs.OnToggleServer
		cbMu.RUnlock()
		if fn != nil {
			go fn()
		}
	})

	systray.AddSeparator()

	mShowWindow = systray.AddMenuItem(labels.show, "Open Main Window")
	mShowWindow.Click(func() {
		cbMu.RLock()
		fn := cbs.OnShowWindow
		cbMu.RUnlock()
		if fn != nil {
			go fn()
		}
	})

	systray.AddSeparator()

	mQuit = systray.AddMenuItem(labels.quit, "Quit Application")
	mQuit.Click(func() {
		cbMu.RLock()
		fn := cbs.OnQuit
		cbMu.RUnlock()
		if fn != nil {
			go fn()
			return
		}
		systray.Quit()
	})
}

func onExit() {}

func UpdateServerState(running bool) {
	labels := labelsForState(running)
	if mServerStatus != nil {
		mServerStatus.SetTitle(labels.status)
	}
	if mServerToggle != nil {
		mServerToggle.SetTitle(labels.toggle)
	}
	if mShowWindow != nil {
		mShowWindow.SetTitle(labels.show)
	}
	if mQuit != nil {
		mQuit.SetTitle(labels.quit)
	}
}

func ActivateApp() {}

func SetDockIconVisible(_ bool) {}

func Quit() {
	systray.Quit()
}
