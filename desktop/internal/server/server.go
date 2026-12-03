package server

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"

	"dkst-even-web-gateway/internal/proxy"
	"dkst-even-web-gateway/internal/scraper"
	"dkst-even-web-gateway/internal/store"
)

type ServerStatus struct {
	Running       bool     `json:"running"`
	Idle          bool     `json:"idle"`
	LastClientAt  string   `json:"lastClientAt,omitempty"`
	Host          string   `json:"host"`
	Port          int      `json:"port"`
	LocalURL      string   `json:"localUrl"`
	LanURLs       []string `json:"lanUrls"`
	TunnelRunning bool     `json:"tunnelRunning"`
	TunnelURL     string   `json:"tunnelUrl"`
	TunnelError   string   `json:"tunnelError,omitempty"`
}

type GatewayServer struct {
	store          *store.Store
	scraper        *scraper.Service
	proxy          *proxy.Service
	onLog          func(string)
	onStatusChange func(ServerStatus)

	mu       sync.Mutex
	httpSrv  *http.Server
	listener net.Listener
	running  bool
	host     string
	port     int

	tunnelCmd     *exec.Cmd
	tunnelRunning bool
	tunnelURL     string
	tunnelError   string
}

func NewGatewayServer(st *store.Store, sc *scraper.Service, onLog func(string)) *GatewayServer {
	gw := &GatewayServer{
		store:   st,
		scraper: sc,
		proxy:   proxy.NewService(),
		onLog:   onLog,
	}
	if sc != nil {
		sc.SetOnIdleChanged(func(idle bool) {
			if idle {
				gw.emitLog("Auto-refresh paused (idle — no recent plugin activity)")
			} else {
				gw.emitLog("Plugin connected — auto-refresh active")
			}
			gw.emitStatus()
		})
	}
	return gw
}

func (s *GatewayServer) SetOnStatusChange(fn func(ServerStatus)) {
	s.mu.Lock()
	s.onStatusChange = fn
	s.mu.Unlock()
}

func (s *GatewayServer) ClearProxyCache(routeID int64) {
	if s.proxy != nil {
		s.proxy.ClearRouteCache(routeID)
	}
}

func (s *GatewayServer) emitStatus() {
	s.mu.Lock()
	fn := s.onStatusChange
	st := s.statusLocked()
	s.mu.Unlock()
	if fn != nil {
		fn(st)
	}
}

func (s *GatewayServer) emitLog(msg string) {
	if s.onLog != nil {
		s.onLog(time.Now().Format("15:04:05") + " " + msg)
	}
}

// Handler returns the HTTP handler (useful for unit tests via httptest).
func (s *GatewayServer) Handler() http.Handler {
	return s.buildMux()
}

func (s *GatewayServer) Start() (ServerStatus, error) {
	s.mu.Lock()
	if s.running {
		st := s.statusLocked()
		s.mu.Unlock()
		return st, nil
	}
	cfg, err := s.store.GetServerConfig()
	if err != nil {
		s.mu.Unlock()
		return ServerStatus{}, err
	}
	addr := fmt.Sprintf("%s:%d", cfg.Host, cfg.Port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		s.mu.Unlock()
		return ServerStatus{}, fmt.Errorf("listen %s: %w", addr, err)
	}
	srv := &http.Server{
		Handler:           s.buildMux(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	s.listener = ln
	s.httpSrv = srv
	s.running = true
	s.host = cfg.Host
	s.port = cfg.Port
	s.scraper.StartScheduler()
	status := s.statusLocked()
	s.mu.Unlock()

	s.emitLog(fmt.Sprintf("Gateway server started on %s", addr))

	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			s.emitLog("Server error: " + err.Error())
		}
	}()

	return status, nil
}

func (s *GatewayServer) Stop() (ServerStatus, error) {
	s.StopTunnel()
	s.mu.Lock()
	if !s.running {
		st := s.statusLocked()
		s.mu.Unlock()
		return st, nil
	}
	srv := s.httpSrv
	s.running = false
	s.httpSrv = nil
	s.listener = nil
	s.scraper.StopScheduler()
	st := s.statusLocked()
	s.mu.Unlock()

	if srv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		_ = srv.Shutdown(ctx)
		cancel()
	}
	s.emitLog("Gateway server stopped")
	return st, nil
}

// Restart cleanly stops and restarts the HTTP server with the current stored config.
func (s *GatewayServer) Restart() (ServerStatus, error) {
	if _, err := s.Stop(); err != nil {
		return s.Status(), err
	}
	return s.Start()
}

// RestartIfEndpointChanged restarts the gateway server if it is currently running
// and its bound host or port differs from the saved config.
func (s *GatewayServer) RestartIfEndpointChanged() (ServerStatus, bool, error) {
	cfg, err := s.store.GetServerConfig()
	if err != nil {
		return s.Status(), false, err
	}
	s.mu.Lock()
	needsRestart := s.running && (s.host != cfg.Host || s.port != cfg.Port)
	s.mu.Unlock()
	if !needsRestart {
		return s.Status(), false, nil
	}
	st, err := s.Restart()
	return st, true, err
}

func (s *GatewayServer) Status() ServerStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.statusLocked()
}

func (s *GatewayServer) statusLocked() ServerStatus {
	port := s.port
	host := s.host
	if !s.running || port == 0 {
		if cfg, err := s.store.GetServerConfig(); err == nil {
			host = cfg.Host
			port = cfg.Port
		} else if port == 0 {
			host = "0.0.0.0"
			port = 4174
		}
	}
	idle := false
	lastClientAt := ""
	if s.scraper != nil {
		idle = s.running && s.scraper.IsIdle()
		if last := s.scraper.LastClientActivity(); !last.IsZero() {
			lastClientAt = last.Format(time.RFC3339)
		}
	}
	return ServerStatus{
		Running:       s.running,
		Idle:          idle,
		LastClientAt:  lastClientAt,
		Host:          host,
		Port:          port,
		LocalURL:      fmt.Sprintf("http://127.0.0.1:%d", port),
		LanURLs:       detectLanURLs(port),
		TunnelRunning: s.tunnelRunning,
		TunnelURL:     s.tunnelURL,
		TunnelError:   s.tunnelError,
	}
}

var tryCloudflareRe = regexp.MustCompile(`https://[a-z0-9-]+\.trycloudflare\.com`)

// StartTunnel launches a Cloudflare Quick Tunnel (requires `cloudflared` in PATH).
func (s *GatewayServer) StartTunnel() (ServerStatus, error) {
	s.mu.Lock()
	if !s.running {
		s.mu.Unlock()
		return s.Status(), errors.New("start the gateway server before launching a tunnel")
	}
	if s.tunnelRunning {
		st := s.statusLocked()
		s.mu.Unlock()
		return st, nil
	}
	bin, err := exec.LookPath("cloudflared")
	if err != nil {
		s.tunnelError = "cloudflared not found in PATH"
		st := s.statusLocked()
		s.mu.Unlock()
		return st, errors.New("cloudflared is not installed or not in PATH")
	}
	target := fmt.Sprintf("http://127.0.0.1:%d", s.port)
	cmd := exec.Command(bin, "tunnel", "--url", target)
	stderr, err := cmd.StderrPipe()
	if err != nil {
		s.mu.Unlock()
		return s.Status(), err
	}
	if err := cmd.Start(); err != nil {
		s.mu.Unlock()
		return s.Status(), err
	}
	s.tunnelCmd = cmd
	s.tunnelRunning = true
	s.tunnelURL = ""
	s.tunnelError = ""
	s.mu.Unlock()

	s.emitLog("Starting Cloudflare Quick Tunnel...")

	urlFound := make(chan string, 1)
	exited := make(chan string, 1)
	go func() {
		scanner := bufio.NewScanner(stderr)
		scanner.Buffer(make([]byte, 0, 64*1024), 512*1024)
		var lastErrLine string
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" {
				continue
			}
			if strings.Contains(strings.ToLower(line), "err") || strings.Contains(strings.ToLower(line), "failed") {
				lastErrLine = line
			}
			if match := tryCloudflareRe.FindString(line); match != "" {
				s.mu.Lock()
				if s.tunnelCmd == cmd && s.tunnelURL == "" {
					s.tunnelURL = match
					select {
					case urlFound <- match:
					default:
					}
				}
				s.mu.Unlock()
				s.emitLog("Tunnel ready: " + match)
			}
		}
		waitErr := cmd.Wait()
		errMsg := ""
		s.mu.Lock()
		if s.tunnelCmd == cmd {
			s.tunnelRunning = false
			s.tunnelCmd = nil
			s.tunnelURL = ""
			if lastErrLine != "" {
				errMsg = lastErrLine
			} else if waitErr != nil {
				errMsg = waitErr.Error()
			} else {
				errMsg = "cloudflared exited unexpectedly"
			}
			s.tunnelError = errMsg
		}
		s.mu.Unlock()
		if errMsg != "" {
			s.emitLog("Cloudflare Tunnel exited: " + errMsg)
			select {
			case exited <- errMsg:
			default:
			}
		} else {
			s.emitLog("Cloudflare Tunnel exited")
		}
	}()

	select {
	case <-urlFound:
		return s.Status(), nil
	case errMsg := <-exited:
		return s.Status(), fmt.Errorf("cloudflare tunnel failed: %s", errMsg)
	case <-time.After(12 * time.Second):
		s.StopTunnel()
		s.mu.Lock()
		s.tunnelError = "timed out waiting for Cloudflare tunnel URL"
		st := s.statusLocked()
		s.mu.Unlock()
		return st, errors.New("timed out waiting for Cloudflare tunnel URL")
	}
}

func (s *GatewayServer) StopTunnel() ServerStatus {
	s.mu.Lock()
	cmd := s.tunnelCmd
	wasRunning := s.tunnelRunning || cmd != nil
	s.tunnelCmd = nil
	s.tunnelRunning = false
	s.tunnelURL = ""
	s.tunnelError = ""
	s.mu.Unlock()

	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
	if wasRunning {
		s.emitLog("Cloudflare Tunnel stopped")
	}
	return s.Status()
}

func detectLanURLs(port int) []string {
	urls := make([]string, 0)
	ifaces, err := net.Interfaces()
	if err != nil {
		return urls
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok {
				continue
			}
			ip4 := ipNet.IP.To4()
			if ip4 == nil || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() {
				continue
			}
			urls = append(urls, fmt.Sprintf("http://%s:%d", ip4.String(), port))
		}
	}
	return urls
}
