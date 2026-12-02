package tray

const AppTitle = "DKST Even Web Gateway"

type Callbacks struct {
	OnShowWindow    func()
	OnToggleServer  func()
	OnQuit          func()
	IsServerRunning func() bool
}

type menuLabels struct {
	status string
	toggle string
	show   string
	quit   string
}

func labelsForState(running bool) menuLabels {
	if running {
		return menuLabels{
			status: "Server: Running",
			toggle: "Stop Server",
			show:   "Open Main Window",
			quit:   "Quit " + AppTitle,
		}
	}
	return menuLabels{
		status: "Server: Stopped",
		toggle: "Start Server",
		show:   "Open Main Window",
		quit:   "Quit " + AppTitle,
	}
}
