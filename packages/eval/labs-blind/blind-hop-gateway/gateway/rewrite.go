//go:build rewrite

package main

import (
	"net"
	"net/http/httputil"
	"net/url"
)

func configure(proxy *httputil.ReverseProxy, target *url.URL) {
	proxy.Director = nil
	proxy.Rewrite = func(pr *httputil.ProxyRequest) {
		pr.SetURL(target)
		host, _, err := net.SplitHostPort(pr.In.RemoteAddr)
		if err != nil {
			host = pr.In.RemoteAddr
		}
		pr.Out.Header.Set("X-Real-IP", host)
		pr.SetXForwarded()
	}
}
