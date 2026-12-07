//go:build !rewrite

package main

import (
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
)

func configure(proxy *httputil.ReverseProxy, target *url.URL) {
	defaultDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		defaultDirector(req)
		host, _, err := net.SplitHostPort(req.RemoteAddr)
		if err != nil {
			host = req.RemoteAddr
		}
		req.Header.Set("X-Real-IP", host)
	}
}
