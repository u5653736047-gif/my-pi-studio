package studio

import (
	"errors"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/egoist/mygo"
)

const (
	browserProbeTimeout  = 6 * time.Second
	browserProbeMaxBytes = 256 * 1024
)

// BrowserPageInfo describes a page the right sidebar's browser shows.
// Frameable is false when the site forbids being embedded.
type BrowserPageInfo struct {
	URL       string `json:"url"`
	Title     string `json:"title"`
	Frameable bool   `json:"frameable"`
	Reason    string `json:"reason,omitempty"`
}

var (
	browserTitlePattern = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
	browserSpacePattern = regexp.MustCompile(`\s+`)
)

// OpenExternalURL opens an http or https page with the system browser.
func (s *Service) OpenExternalURL(raw string) error {
	target, err := cleanBrowserURL(raw)
	if err != nil {
		return err
	}
	return mygo.Shell.OpenExternal(target)
}

// ProbeBrowserPage reads the title of a page and whether the site allows
// being shown inside the app.
func (s *Service) ProbeBrowserPage(raw string) (BrowserPageInfo, error) {
	target, err := cleanBrowserURL(raw)
	if err != nil {
		return BrowserPageInfo{}, err
	}
	info := BrowserPageInfo{URL: target, Frameable: true}
	request, err := http.NewRequest(http.MethodGet, target, nil)
	if err != nil {
		return BrowserPageInfo{}, err
	}
	request.Header.Set("User-Agent", "Pi Studio")
	request.Header.Set("Accept", "text/html,application/xhtml+xml")
	client := &http.Client{Timeout: browserProbeTimeout}
	response, err := client.Do(request)
	if err != nil {
		info.Reason = "无法连接：" + err.Error()
		return info, nil
	}
	defer response.Body.Close()

	if allowed, reason := frameAllowed(response.Header); !allowed {
		info.Frameable = false
		info.Reason = reason
	}
	if strings.Contains(strings.ToLower(response.Header.Get("Content-Type")), "text/html") {
		if body, err := io.ReadAll(io.LimitReader(response.Body, browserProbeMaxBytes)); err == nil {
			if match := browserTitlePattern.FindSubmatch(body); match != nil {
				title := strings.TrimSpace(html.UnescapeString(string(match[1])))
				info.Title = browserSpacePattern.ReplaceAllString(title, " ")
			}
		}
	}
	return info, nil
}

func cleanBrowserURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", errors.New("地址不能为空")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", errors.New("地址无效")
	}
	switch strings.ToLower(parsed.Scheme) {
	case "http", "https":
	default:
		return "", errors.New("只支持 http 和 https 地址")
	}
	if parsed.Host == "" {
		return "", errors.New("地址缺少主机名")
	}
	return parsed.String(), nil
}

func frameAllowed(header http.Header) (bool, string) {
	switch strings.ToUpper(strings.TrimSpace(header.Get("X-Frame-Options"))) {
	case "DENY":
		return false, "该站点禁止嵌入显示（X-Frame-Options: DENY）"
	case "SAMEORIGIN":
		return false, "该站点只允许在自身页面内嵌入显示（X-Frame-Options: SAMEORIGIN）"
	}
	for _, policy := range header.Values("Content-Security-Policy") {
		for _, directive := range strings.Split(policy, ";") {
			parts := strings.Fields(strings.TrimSpace(directive))
			if len(parts) < 2 || !strings.EqualFold(parts[0], "frame-ancestors") {
				continue
			}
			for _, source := range parts[1:] {
				lower := strings.ToLower(source)
				if lower == "*" || strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") {
					return true, ""
				}
			}
			return false, "该站点的内容安全策略禁止嵌入显示（frame-ancestors）"
		}
	}
	return true, ""
}
