//go:build darwin

package autostart

import (
	"strings"
	"testing"
)

func TestRenderLaunchAgentPlist(t *testing.T) {
	plist := renderLaunchAgentPlist("/Applications/DKST Even Web Gateway.app/Contents/MacOS/DKST Even Web Gateway")
	if !strings.Contains(plist, "<string>com.dinkisstyle.evenwebgateway</string>") {
		t.Fatalf("missing bundle label in plist: %s", plist)
	}
	if !strings.Contains(plist, "<key>RunAtLoad</key>") {
		t.Fatalf("missing RunAtLoad key in plist: %s", plist)
	}
}
