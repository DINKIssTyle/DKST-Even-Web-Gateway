//go:build darwin

package tray

/*
#include <stdlib.h>
#cgo darwin CFLAGS: -x objective-c -fobjc-arc
#cgo darwin LDFLAGS: -framework Cocoa
void DKSTWebGWInitStatusItem(const unsigned char *iconBytes, int iconLength);
void DKSTWebGWUpdateStatusItem(const char *statusTitle, const char *toggleTitle,
                               const char *showTitle, const char *quitTitle);
void DKSTWebGWRemoveStatusItem(void);
void DKSTWebGWActivateApp(void);
void DKSTWebGWSetDockIconVisible(int visible);
*/
import "C"

import (
	"sync"
	"unsafe"
)

var (
	cbMu sync.RWMutex
	cbs  Callbacks
)

func Init(callbacks Callbacks, iconData []byte) {
	cbMu.Lock()
	cbs = callbacks
	cbMu.Unlock()

	if len(iconData) == 0 {
		C.DKSTWebGWInitStatusItem(nil, 0)
	} else {
		C.DKSTWebGWInitStatusItem((*C.uchar)(unsafe.Pointer(&iconData[0])), C.int(len(iconData)))
	}
	running := callbacks.IsServerRunning != nil && callbacks.IsServerRunning()
	UpdateServerState(running)
}

func UpdateServerState(running bool) {
	labels := labelsForState(running)
	status := C.CString(labels.status)
	toggle := C.CString(labels.toggle)
	show := C.CString(labels.show)
	quit := C.CString(labels.quit)
	defer C.free(unsafe.Pointer(status))
	defer C.free(unsafe.Pointer(toggle))
	defer C.free(unsafe.Pointer(show))
	defer C.free(unsafe.Pointer(quit))
	C.DKSTWebGWUpdateStatusItem(status, toggle, show, quit)
}

func ActivateApp() {
	C.DKSTWebGWActivateApp()
}

func SetDockIconVisible(visible bool) {
	if visible {
		C.DKSTWebGWSetDockIconVisible(1)
	} else {
		C.DKSTWebGWSetDockIconVisible(0)
	}
}

func Quit() {
	C.DKSTWebGWRemoveStatusItem()
}

//export DKSTWebGWShowMainWindow
func DKSTWebGWShowMainWindow() {
	cbMu.RLock()
	fn := cbs.OnShowWindow
	cbMu.RUnlock()
	if fn != nil {
		go fn()
	}
}

//export DKSTWebGWToggleServer
func DKSTWebGWToggleServer() {
	cbMu.RLock()
	fn := cbs.OnToggleServer
	cbMu.RUnlock()
	if fn != nil {
		go fn()
	}
}

//export DKSTWebGWQuit
func DKSTWebGWQuit() {
	cbMu.RLock()
	fn := cbs.OnQuit
	cbMu.RUnlock()
	if fn != nil {
		go fn()
	}
}
