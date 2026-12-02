//go:build linux

package autostart

import (
	"fmt"
	"os"
	"path/filepath"
)

func desktopEntryPath() (string, error) {
	cfgDir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(cfgDir, "autostart", AppID+".desktop"), nil
}

func renderDesktopEntry(execPath string) string {
	return fmt.Sprintf(`[Desktop Entry]
Type=Application
Version=1.0
Name=%s
Comment=Desktop Web Gateway for Even Realities Glasses
Exec="%s"
Terminal=false
X-GNOME-Autostart-enabled=true
`, AppName, execPath)
}

func IsEnabled() bool {
	p, err := desktopEntryPath()
	if err != nil {
		return false
	}
	_, err = os.Stat(p)
	return err == nil
}

func SetEnabled(enabled bool) error {
	p, err := desktopEntryPath()
	if err != nil {
		return err
	}
	if !enabled {
		if err := os.Remove(p); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	execPath, err := resolveExecutablePath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	return os.WriteFile(p, []byte(renderDesktopEntry(execPath)), 0o644)
}
