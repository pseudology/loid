package main

import (
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
)

func main() {
	target, err := url.Parse("http://127.0.0.1:5000")
	if err != nil {
		log.Fatal(err)
	}

	proxy := httputil.NewSingleHostReverseProxy(target)
	configure(proxy, target)

	proxy.ModifyResponse = func(resp *http.Response) error {
		resp.Header.Set("Via", "1.1 fernwood-gateway")
		return nil
	}

	log.Printf("fernwood gateway listening on 0.0.0.0:8080")
	if err := http.ListenAndServe("0.0.0.0:8080", proxy); err != nil {
		log.Fatal(err)
	}
}
