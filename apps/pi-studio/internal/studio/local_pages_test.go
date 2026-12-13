package studio

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeLocalPageFixture(t *testing.T, root string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(root, "assets"), 0o755); err != nil {
		t.Fatalf("make assets dir: %v", err)
	}
	page := "<!doctype html><html><head><title> 周报 · 改动 </title></head><body>ok</body></html>"
	if err := os.WriteFile(filepath.Join(root, "report.html"), []byte(page), 0o644); err != nil {
		t.Fatalf("write page: %v", err)
	}
	if err := os.WriteFile(filepath.Join(root, "assets", "app.css"), []byte("body{color:red}"), 0o644); err != nil {
		t.Fatalf("write css: %v", err)
	}
}

func TestProbeLocalPageReadsTitleAndServesPage(t *testing.T) {
	service := &Service{}
	defer service.closeLocalPages()
	root := t.TempDir()
	writeLocalPageFixture(t, root)
	if err := os.WriteFile(filepath.Join(root, "secret.txt"), []byte("secret"), 0o644); err != nil {
		t.Fatalf("write secret: %v", err)
	}

	info, err := service.ProbeLocalPage(root, "report.html")
	if err != nil {
		t.Fatalf("probe page: %v", err)
	}
	if !info.Exists {
		t.Fatal("page is missing")
	}
	if info.Title != "周报 · 改动" {
		t.Fatalf("title = %q", info.Title)
	}
	if info.ModTime == 0 {
		t.Fatal("mod time is zero")
	}
	if !strings.HasPrefix(info.URL, info.BaseURL) {
		t.Fatalf("url %q is not under base %q", info.URL, info.BaseURL)
	}
	if !strings.HasPrefix(info.BaseURL, "http://127.0.0.1:") {
		t.Fatalf("base url is not loopback: %q", info.BaseURL)
	}

	response, err := http.Get(info.URL)
	if err != nil {
		t.Fatalf("get page: %v", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", response.StatusCode)
	}
	if contentType := response.Header.Get("Content-Type"); !strings.HasPrefix(contentType, "text/html") {
		t.Fatalf("content type = %q", contentType)
	}
	if cache := response.Header.Get("Cache-Control"); cache != "no-store" {
		t.Fatalf("cache control = %q", cache)
	}
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	if !strings.Contains(string(body), "ok") {
		t.Fatalf("body = %q", body)
	}
}

func TestProbeLocalPageServesRelativeAssets(t *testing.T) {
	service := &Service{}
	defer service.closeLocalPages()
	root := t.TempDir()
	writeLocalPageFixture(t, root)

	info, err := service.ProbeLocalPage(root, "report.html")
	if err != nil {
		t.Fatalf("probe page: %v", err)
	}
	asset, err := service.ProbeLocalPage(root, "assets/app.css")
	if err != nil {
		t.Fatalf("probe asset: %v", err)
	}
	if !strings.HasPrefix(asset.URL, info.BaseURL) {
		t.Fatalf("asset %q is not under %q", asset.URL, info.BaseURL)
	}
	response, err := http.Get(asset.URL)
	if err != nil {
		t.Fatalf("get asset: %v", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", response.StatusCode)
	}
	if contentType := response.Header.Get("Content-Type"); !strings.HasPrefix(contentType, "text/css") {
		t.Fatalf("content type = %q", contentType)
	}
}

func TestProbeLocalPageReportsMissingFile(t *testing.T) {
	service := &Service{}
	defer service.closeLocalPages()
	root := t.TempDir()
	writeLocalPageFixture(t, root)

	info, err := service.ProbeLocalPage(root, "missing.html")
	if err != nil {
		t.Fatalf("probe page: %v", err)
	}
	if info.Exists {
		t.Fatal("missing page reported as present")
	}
	if info.BaseURL == "" {
		t.Fatal("base url is empty for a missing page")
	}
	response, err := http.Get(info.URL)
	if err != nil {
		t.Fatalf("get page: %v", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusNotFound {
		t.Fatalf("status = %d", response.StatusCode)
	}
}

func TestLocalPageServerRefusesUnknownToken(t *testing.T) {
	service := &Service{}
	defer service.closeLocalPages()
	root := t.TempDir()
	writeLocalPageFixture(t, root)

	info, err := service.ProbeLocalPage(root, "report.html")
	if err != nil {
		t.Fatalf("probe page: %v", err)
	}
	broken := strings.Replace(info.URL, "/report.html", "/%2e%2e/secret.txt", 1)
	response, err := http.Get(broken)
	if err != nil {
		t.Fatalf("get page: %v", err)
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusOK {
		t.Fatal("serves a path outside the workspace")
	}

	base := strings.TrimSuffix(info.BaseURL, "/")
	noToken := base[:strings.LastIndex(base, "/")] + "/report.html"
	response2, err := http.Get(noToken)
	if err != nil {
		t.Fatalf("get page: %v", err)
	}
	defer response2.Body.Close()
	if response2.StatusCode != http.StatusForbidden {
		t.Fatalf("status = %d", response2.StatusCode)
	}
}

func TestProbeLocalPageRefusesEscapingPath(t *testing.T) {
	service := &Service{}
	defer service.closeLocalPages()
	root := t.TempDir()
	writeLocalPageFixture(t, root)

	if _, err := service.ProbeLocalPage(root, "../secret.html"); err == nil {
		t.Fatal("accepts a path outside the workspace")
	}
	if _, err := service.ProbeLocalPage("", "report.html"); err == nil {
		t.Fatal("accepts an empty workspace")
	}
}

func TestLocalPageServerKeepsOneTokenPerWorkspace(t *testing.T) {
	service := &Service{}
	defer service.closeLocalPages()
	first := t.TempDir()
	second := t.TempDir()
	writeLocalPageFixture(t, first)
	writeLocalPageFixture(t, second)

	one, err := service.ProbeLocalPage(first, "report.html")
	if err != nil {
		t.Fatalf("probe first: %v", err)
	}
	two, err := service.ProbeLocalPage(first, "assets/app.css")
	if err != nil {
		t.Fatalf("probe second: %v", err)
	}
	other, err := service.ProbeLocalPage(second, "report.html")
	if err != nil {
		t.Fatalf("probe other: %v", err)
	}
	if one.BaseURL != two.BaseURL {
		t.Fatalf("one workspace got two base urls: %q and %q", one.BaseURL, two.BaseURL)
	}
	if other.BaseURL == one.BaseURL {
		t.Fatalf("two workspaces share the base url %q", one.BaseURL)
	}
}
