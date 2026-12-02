package scraper

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
)

var (
	ErrDisallowedURL = errors.New("disallowed target url")
	ErrPrivateHost   = errors.New("private or local network host is blocked")
)

func IsPublicIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return false
	}
	// Block CGNAT 100.64.0.0/10
	if ip4 := ip.To4(); ip4 != nil {
		if ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127 {
			return false
		}
		if ip4[0] == 0 {
			return false
		}
	}
	return true
}

// ValidateURL validates scheme and optionally enforces public network destinations.
func ValidateURL(ctx context.Context, rawURL string, allowPrivate bool) (*url.URL, []net.IP, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u == nil {
		return nil, nil, fmt.Errorf("%w: invalid url", ErrDisallowedURL)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, nil, fmt.Errorf("%w: unsupported scheme %q", ErrDisallowedURL, u.Scheme)
	}
	if u.User != nil {
		return nil, nil, fmt.Errorf("%w: credentials in url not allowed", ErrDisallowedURL)
	}
	host := u.Hostname()
	if host == "" {
		return nil, nil, fmt.Errorf("%w: empty hostname", ErrDisallowedURL)
	}

	if !allowPrivate {
		lower := strings.ToLower(host)
		if lower == "localhost" || strings.HasSuffix(lower, ".localhost") {
			return nil, nil, ErrPrivateHost
		}
		if ip := net.ParseIP(host); ip != nil {
			if !IsPublicIP(ip) {
				return nil, nil, ErrPrivateHost
			}
			return u, []net.IP{ip}, nil
		}
		ips, err := net.DefaultResolver.LookupIP(ctx, "ip", host)
		if err != nil || len(ips) == 0 {
			return nil, nil, fmt.Errorf("resolve host %s: %w", host, err)
		}
		for _, ip := range ips {
			if !IsPublicIP(ip) {
				return nil, nil, ErrPrivateHost
			}
		}
		return u, ips, nil
	}

	return u, nil, nil
}
