package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"dkst-even-web-gateway/internal/ai"
	"dkst-even-web-gateway/internal/autostart"
	"dkst-even-web-gateway/internal/scraper"
	"dkst-even-web-gateway/internal/server"
	"dkst-even-web-gateway/internal/store"
	"dkst-even-web-gateway/internal/tray"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

type App struct {
	ctx      context.Context
	store    *store.Store
	scraper  *scraper.Service
	gateway  *server.GatewayServer
	trayIcon []byte
	quitting atomic.Bool

	logMu sync.Mutex
	logs  []string
}

func NewApp(trayIcon []byte) *App {
	return &App{
		trayIcon: trayIcon,
		logs:     make([]string, 0, 200),
	}
}

func (a *App) appendLog(line string) {
	a.logMu.Lock()
	a.logs = append(a.logs, line)
	if len(a.logs) > 200 {
		a.logs = a.logs[len(a.logs)-200:]
	}
	a.logMu.Unlock()
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "gateway:log", line)
	}
}

func defaultDBPath() string {
	dir, err := os.UserConfigDir()
	if err != nil || dir == "" {
		return filepath.Join("data", "gateway.db")
	}
	target := filepath.Join(dir, "DKST Even Web Gateway", "gateway.db")
	legacy := filepath.Join(dir, "DKST-Even-Web-Gateway", "gateway.db")
	// Preserve previously registered sites if migrating from legacy hyphenated directory.
	if _, err := os.Stat(target); os.IsNotExist(err) {
		if data, readErr := os.ReadFile(legacy); readErr == nil {
			if mkErr := os.MkdirAll(filepath.Dir(target), 0o755); mkErr == nil {
				_ = os.WriteFile(target, data, 0o644)
			}
		}
	}
	return target
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	st, err := store.Open(defaultDBPath())
	if err != nil {
		a.appendLog("DB open failed: " + err.Error())
		return
	}
	a.store = st
	a.scraper = scraper.NewService(st)
	a.gateway = server.NewGatewayServer(st, a.scraper, a.appendLog)
	a.gateway.SetOnStatusChange(func(st server.ServerStatus) {
		a.notifyServerState(st)
	})

	if cfg, err := st.GetServerConfig(); err == nil && cfg.AutoStartServer {
		if _, err := a.gateway.Start(); err != nil {
			a.appendLog("Auto-start failed: " + err.Error())
		}
	}

	tray.Init(tray.Callbacks{
		OnShowWindow:    a.ShowMainWindow,
		OnToggleServer:  a.ToggleServerFromTray,
		OnQuit:          a.Quit,
		IsServerRunning: a.IsServerRunning,
	}, a.trayIcon)
}

func (a *App) shutdown(ctx context.Context) {
	tray.Quit()
	if a.gateway != nil {
		_, _ = a.gateway.Stop()
	}
	if a.store != nil {
		_ = a.store.Close()
	}
}

func (a *App) IsQuitting() bool {
	return a.quitting.Load()
}

func (a *App) IsServerRunning() bool {
	return a.gateway != nil && a.gateway.Status().Running
}

func (a *App) ShowMainWindow() {
	if a.ctx == nil {
		return
	}
	tray.SetDockIconVisible(true)
	runtime.WindowUnminimise(a.ctx)
	runtime.WindowShow(a.ctx)
	tray.ActivateApp()
}

func (a *App) HideToTray() {
	if a.ctx == nil {
		return
	}
	runtime.WindowHide(a.ctx)
	tray.SetDockIconVisible(false)
}

func (a *App) Quit() {
	a.quitting.Store(true)
	tray.Quit()
	if a.ctx != nil {
		runtime.Quit(a.ctx)
	}
}

func (a *App) ToggleServerFromTray() {
	if a.gateway == nil {
		return
	}
	if a.gateway.Status().Running {
		_, _ = a.StopServer()
	} else {
		_, _ = a.StartServer()
	}
}

func (a *App) notifyServerState(st server.ServerStatus) {
	tray.UpdateServerState(st.Running)
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "gateway:status", st)
	}
}

var errAppNotReady = errors.New("gateway backend is not initialized")

func (a *App) GetServerStatus() server.ServerStatus {
	if a.gateway == nil {
		return server.ServerStatus{}
	}
	return a.gateway.Status()
}

func (a *App) StartServer() (server.ServerStatus, error) {
	if a.gateway == nil {
		return server.ServerStatus{}, errAppNotReady
	}
	st, err := a.gateway.Start()
	a.notifyServerState(st)
	return st, err
}

func (a *App) StopServer() (server.ServerStatus, error) {
	if a.gateway == nil {
		return server.ServerStatus{}, errAppNotReady
	}
	st, err := a.gateway.Stop()
	a.notifyServerState(st)
	return st, err
}

func (a *App) StartTunnel() (server.ServerStatus, error) {
	if a.gateway == nil {
		return server.ServerStatus{}, errAppNotReady
	}
	return a.gateway.StartTunnel()
}

func (a *App) StopTunnel() server.ServerStatus {
	if a.gateway == nil {
		return server.ServerStatus{}
	}
	return a.gateway.StopTunnel()
}

func (a *App) GetServerConfig() (store.ServerConfig, error) {
	if a.store == nil {
		return store.DefaultServerConfig(), errAppNotReady
	}
	cfg, err := a.store.GetServerConfig()
	if err != nil {
		return cfg, err
	}
	cfg.LaunchAtLogin = autostart.IsEnabled()
	return cfg, nil
}

func (a *App) SaveServerConfig(cfg store.ServerConfig) (store.ServerConfig, error) {
	if a.store == nil {
		return cfg, errAppNotReady
	}
	if err := autostart.SetEnabled(cfg.LaunchAtLogin); err != nil {
		a.appendLog("Launch-at-login update failed: " + err.Error())
		return cfg, fmt.Errorf("failed to update system startup setting: %w", err)
	}
	saved, err := a.store.SaveServerConfig(cfg)
	if err != nil {
		return saved, err
	}
	saved.LaunchAtLogin = autostart.IsEnabled()
	a.appendLog("Server config saved")
	if a.gateway != nil {
		st, restarted, restartErr := a.gateway.RestartIfEndpointChanged()
		if restartErr != nil {
			a.appendLog("Server restart failed: " + restartErr.Error())
			return saved, fmt.Errorf("config saved, but server restart failed: %w", restartErr)
		}
		if restarted {
			a.appendLog(fmt.Sprintf("Gateway server restarted on %s:%d", saved.Host, saved.Port))
			a.notifyServerState(st)
		}
	}
	return saved, nil
}

func (a *App) GenerateAPIToken() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (a *App) ListSites() ([]store.Site, error) {
	if a.store == nil {
		return nil, errAppNotReady
	}
	return a.store.ListSites(false)
}

func (a *App) CreateSite(site store.Site) (store.Site, error) {
	if a.store == nil {
		return store.Site{}, errAppNotReady
	}
	created, err := a.store.CreateSite(site)
	if err != nil {
		return store.Site{}, err
	}
	a.appendLog("Site added: " + created.Name)
	if created.Enabled && created.Kind != store.SiteKindCollection && a.scraper != nil {
		go func(siteID int64, name string) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			if _, err := a.scraper.RefreshSite(ctx, siteID); err != nil {
				a.appendLog("Initial refresh failed (" + name + "): " + err.Error())
			} else {
				a.appendLog("Initial refresh done: " + name)
			}
		}(created.ID, created.Name)
	}
	return created, nil
}

func (a *App) UpdateSite(site store.Site) (store.Site, error) {
	if a.store == nil {
		return store.Site{}, errAppNotReady
	}
	updated, err := a.store.UpdateSite(site)
	if err != nil {
		return store.Site{}, err
	}
	a.appendLog("Site updated: " + updated.Name)
	return updated, nil
}

func (a *App) MoveSite(id int64, direction string) ([]store.Site, error) {
	if a.store == nil {
		return nil, errAppNotReady
	}
	return a.store.MoveSite(id, direction)
}

func (a *App) ReorderSites(ids []int64) ([]store.Site, error) {
	if a.store == nil {
		return nil, errAppNotReady
	}
	return a.store.ReorderSites(ids)
}

func (a *App) DeleteSite(id int64) error {
	if a.store == nil {
		return errAppNotReady
	}
	if err := a.store.DeleteSite(id); err != nil {
		return err
	}
	a.appendLog("Site deleted")
	return nil
}

func (a *App) RefreshSite(id int64) (store.Site, error) {
	if a.scraper == nil {
		return store.Site{}, errAppNotReady
	}
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	site, err := a.scraper.RefreshSite(ctx, id)
	if err != nil {
		a.appendLog("Refresh failed: " + err.Error())
		return site, err
	}
	a.appendLog("Refreshed: " + site.Name)
	return site, nil
}

func (a *App) RefreshAllSites() (scraper.RefreshAllResult, error) {
	if a.scraper == nil {
		return scraper.RefreshAllResult{}, errAppNotReady
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	res := a.scraper.RefreshAllSites(ctx)
	a.appendLog(fmt.Sprintf("Refreshed all sites: %d/%d succeeded", res.Succeeded, res.Total))
	return res, nil
}

func (a *App) TestSite(draft store.Site) scraper.TestSiteResult {
	if a.scraper == nil {
		return scraper.TestSiteResult{Error: errAppNotReady.Error()}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	return a.scraper.TestSite(ctx, draft)
}

func (a *App) ListArticles(siteID int64) ([]store.ArticleSummary, error) {
	if a.store == nil {
		return nil, errAppNotReady
	}
	site, err := a.store.GetSite(siteID)
	if err == nil && site.Kind == store.SiteKindCollection {
		opts := store.CollectionQueryOptions(site, 60, 0)
		items, _, listErr := a.store.ListFilteredArticles(opts)
		return items, listErr
	}
	return a.store.ListArticles(siteID, 60, 0)
}

func (a *App) GetArticle(articleID int64) (store.Article, error) {
	if a.scraper == nil {
		return store.Article{}, errAppNotReady
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return a.scraper.EnsureArticleContent(ctx, articleID)
}

func (a *App) GetLogs() []string {
	a.logMu.Lock()
	defer a.logMu.Unlock()
	out := make([]string, len(a.logs))
	copy(out, a.logs)
	return out
}

func (a *App) GetAIConfig() (store.AIConfig, error) {
	if a.store == nil {
		return store.DefaultAIConfig(), errAppNotReady
	}
	return a.store.GetAIConfig()
}

func (a *App) SaveAIConfig(cfg store.AIConfig) (store.AIConfig, error) {
	if a.store == nil {
		return cfg, errAppNotReady
	}
	saved, err := a.store.SaveAIConfig(cfg)
	if err != nil {
		return saved, err
	}
	a.appendLog("AI config saved")
	return saved, nil
}

func (a *App) ListAIModels(endpoint string, apiKey string) ([]string, error) {
	if a.scraper == nil {
		return nil, errAppNotReady
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return a.scraper.AIClient().ListModels(ctx, ai.Config{
		Endpoint: endpoint,
		APIKey:   apiKey,
	})
}

func (a *App) TestAIConnection(endpoint string, apiKey string, model string) (ai.TestResult, error) {
	if a.scraper == nil {
		return ai.TestResult{}, errAppNotReady
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	res, err := a.scraper.AIClient().TestConnection(ctx, ai.Config{
		Endpoint: endpoint,
		APIKey:   apiKey,
		Model:    model,
	})
	if err != nil {
		a.appendLog("AI test failed: " + err.Error())
		return res, err
	}
	a.appendLog(fmt.Sprintf("AI test OK (%s, %dms)", res.Model, res.LatencyMs))
	return res, nil
}

func (a *App) SaveSiteAIPrompts(siteID int64, titlePrompt string, contentPrompt string) (store.Site, error) {
	if a.store == nil {
		return store.Site{}, errAppNotReady
	}
	updated, err := a.store.UpdateSiteAIPrompts(siteID, titlePrompt, contentPrompt)
	if err != nil {
		return store.Site{}, err
	}
	a.appendLog("Site AI prompts saved: " + updated.Name)
	if a.scraper != nil && updated.TitleAIPrompt != "" {
		a.scraper.ProcessSiteAITitlesAsync(updated.ID)
	}
	return updated, nil
}

func (a *App) ListProxyRoutes() ([]store.ProxyRoute, error) {
	if a.store == nil {
		return nil, errAppNotReady
	}
	return a.store.ListProxyRoutes()
}

func (a *App) CreateProxyRoute(route store.ProxyRoute) (store.ProxyRoute, error) {
	if a.store == nil {
		return store.ProxyRoute{}, errAppNotReady
	}
	created, err := a.store.CreateProxyRoute(route)
	if err != nil {
		return store.ProxyRoute{}, err
	}
	a.appendLog("CORS Proxy added: " + created.Name + " (/api/proxy/" + created.Slug + ")")
	return created, nil
}

func (a *App) UpdateProxyRoute(route store.ProxyRoute) (store.ProxyRoute, error) {
	if a.store == nil {
		return store.ProxyRoute{}, errAppNotReady
	}
	updated, err := a.store.UpdateProxyRoute(route)
	if err != nil {
		return store.ProxyRoute{}, err
	}
	if a.gateway != nil {
		a.gateway.ClearProxyCache(updated.ID)
	}
	a.appendLog("CORS Proxy updated: " + updated.Name + " (/api/proxy/" + updated.Slug + ")")
	return updated, nil
}

func (a *App) DeleteProxyRoute(id int64) error {
	if a.store == nil {
		return errAppNotReady
	}
	if err := a.store.DeleteProxyRoute(id); err != nil {
		return err
	}
	if a.gateway != nil {
		a.gateway.ClearProxyCache(id)
	}
	a.appendLog("CORS Proxy deleted")
	return nil
}
