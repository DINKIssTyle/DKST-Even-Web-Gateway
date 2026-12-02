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
	"time"

	"dkst-even-web-gateway/internal/scraper"
	"dkst-even-web-gateway/internal/server"
	"dkst-even-web-gateway/internal/store"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

type App struct {
	ctx     context.Context
	store   *store.Store
	scraper *scraper.Service
	gateway *server.GatewayServer

	logMu sync.Mutex
	logs  []string
}

func NewApp() *App {
	return &App{
		logs: make([]string, 0, 200),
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
	return filepath.Join(dir, "DKST-Even-Web-Gateway", "gateway.db")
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

	if cfg, err := st.GetServerConfig(); err == nil && cfg.AutoStartServer {
		if _, err := a.gateway.Start(); err != nil {
			a.appendLog("Auto-start failed: " + err.Error())
		}
	}
}

func (a *App) shutdown(ctx context.Context) {
	if a.gateway != nil {
		_, _ = a.gateway.Stop()
	}
	if a.store != nil {
		_ = a.store.Close()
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
	return a.gateway.Start()
}

func (a *App) StopServer() (server.ServerStatus, error) {
	if a.gateway == nil {
		return server.ServerStatus{}, errAppNotReady
	}
	return a.gateway.Stop()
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
	return a.store.GetServerConfig()
}

func (a *App) SaveServerConfig(cfg store.ServerConfig) (store.ServerConfig, error) {
	if a.store == nil {
		return cfg, errAppNotReady
	}
	saved, err := a.store.SaveServerConfig(cfg)
	if err != nil {
		return saved, err
	}
	a.appendLog("Server config saved")
	if a.gateway != nil {
		_, restarted, restartErr := a.gateway.RestartIfEndpointChanged()
		if restartErr != nil {
			a.appendLog("Server restart failed: " + restartErr.Error())
			return saved, fmt.Errorf("config saved, but server restart failed: %w", restartErr)
		}
		if restarted {
			a.appendLog(fmt.Sprintf("Gateway server restarted on %s:%d", saved.Host, saved.Port))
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
	if created.Enabled && a.scraper != nil {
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
