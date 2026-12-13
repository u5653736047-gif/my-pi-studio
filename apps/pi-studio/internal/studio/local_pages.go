package studio

import (
	"crypto/rand"
	"encoding/hex"
	"html"
	"io"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// localPageTitleMaxBytes is how much of a local page the title reader looks at.
const localPageTitleMaxBytes = 256 * 1024

// LocalPageInfo describes a workspace HTML file the browser panel shows. URL is
// the loopback address the frame loads; BaseURL is the same for every file of
// the workspace, so the frontend asks for it once per workspace.
type LocalPageInfo struct {
	URL     string `json:"url"`
	BaseURL string `json:"baseUrl"`
	Exists  bool   `json:"exists"`
	Title   string `json:"title"`
	ModTime int64  `json:"modTime"`
}

type localPageHost struct {
	server *http.Server
	mu     sync.Mutex
	tokens map[string]string
	// port never changes after the server starts.
	port int
}

// ProbeLocalPage resolves one workspace file to the loopback address the
// browser panel loads, and reads the page title and modification time.
func (s *Service) ProbeLocalPage(projectPath, relativePath string) (LocalPageInfo, error) {
	dir, err := cleanDirectory(projectPath)
	if err != nil {
		return LocalPageInfo{}, err
	}
	clean, err := cleanRelativePath(relativePath)
	if err != nil {
		return LocalPageInfo{}, err
	}
	base, err := s.localPageBaseURL(dir)
	if err != nil {
		return LocalPageInfo{}, err
	}
	info := LocalPageInfo{URL: base + escapeLocalPagePath(clean), BaseURL: base}

	absolute := filepath.Join(dir, filepath.FromSlash(clean))
	stat, err := os.Stat(absolute)
	if err != nil || stat.IsDir() {
		info.Exists = false
		return info, nil
	}
	info.Exists = true
	info.ModTime = stat.ModTime().UnixMilli()
	info.Title = readLocalPageTitle(absolute)
	return info, nil
}

// localPageBaseURL starts the loopback page server on first use and returns
// the address for one workspace. Each workspace gets its own token, so a page
// of another workspace cannot read this one.
func (s *Service) localPageBaseURL(dir string) (string, error) {
	root, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", err
	}
	s.localPagesMu.Lock()
	defer s.localPagesMu.Unlock()
	if s.localPages == nil {
		host, err := startLocalPageHost()
		if err != nil {
			return "", err
		}
		s.localPages = host
	}
	host := s.localPages
	host.mu.Lock()
	defer host.mu.Unlock()
	for token, known := range host.tokens {
		if samePath(known, root) {
			return host.baseURL(token), nil
		}
	}
	token := newLocalPageToken()
	host.tokens[token] = root
	return host.baseURL(token), nil
}

// closeLocalPages stops the loopback page server. Tests call it; the app keeps
// the server until the process exits.
func (s *Service) closeLocalPages() {
	s.localPagesMu.Lock()
	host := s.localPages
	s.localPages = nil
	s.localPagesMu.Unlock()
	if host == nil {
		return
	}
	_ = host.server.Close()
}

func startLocalPageHost() (*localPageHost, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	host := &localPageHost{tokens: map[string]string{}, port: listener.Addr().(*net.TCPAddr).Port}
	server := &http.Server{Handler: host, ReadHeaderTimeout: 5 * time.Second}
	host.server = server
	go func() {
		_ = server.Serve(listener)
	}()
	return host, nil
}

func newLocalPageToken() string {
	buffer := make([]byte, 16)
	if _, err := rand.Read(buffer); err != nil {
		return hex.EncodeToString([]byte(time.Now().Format(time.RFC3339Nano)))
	}
	return hex.EncodeToString(buffer)
}

func escapeLocalPagePath(clean string) string {
	segments := strings.Split(clean, "/")
	for index, segment := range segments {
		segments[index] = escapePathSegment(segment)
	}
	return strings.Join(segments, "/")
}

// escapePathSegment escapes one path segment and leaves the bytes that are safe
// in a URL path alone.
func escapePathSegment(segment string) string {
	var builder strings.Builder
	for _, char := range []byte(segment) {
		if isLocalPagePathByte(char) {
			builder.WriteByte(char)
			continue
		}
		builder.WriteByte('%')
		builder.WriteString(strings.ToUpper(hex.EncodeToString([]byte{char})))
	}
	return builder.String()
}

func isLocalPagePathByte(char byte) bool {
	switch {
	case char >= 'a' && char <= 'z':
		return true
	case char >= 'A' && char <= 'Z':
		return true
	case char >= '0' && char <= '9':
		return true
	}
	switch char {
	case '-', '_', '.', '~', '!', '$', '&', '\'', '(', ')', '*', '+', ',', ';', '=', '@':
		return true
	}
	return false
}

// readLocalPageTitle returns the title element of a page, or an empty string.
func readLocalPageTitle(absolute string) string {
	file, err := os.Open(absolute)
	if err != nil {
		return ""
	}
	defer file.Close()
	body, err := io.ReadAll(io.LimitReader(file, localPageTitleMaxBytes))
	if err != nil {
		return ""
	}
	match := browserTitlePattern.FindSubmatch(body)
	if match == nil {
		return ""
	}
	title := strings.TrimSpace(html.UnescapeString(string(match[1])))
	return browserSpacePattern.ReplaceAllString(title, " ")
}

// ServeHTTP answers one loopback request for a workspace file.
func (h *localPageHost) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet && request.Method != http.MethodHead {
		http.Error(writer, "只支持读取", http.StatusMethodNotAllowed)
		return
	}
	token, rest, ok := splitLocalPagePath(request.URL.Path)
	if !ok {
		http.Error(writer, "地址无效", http.StatusForbidden)
		return
	}
	h.mu.Lock()
	root, known := h.tokens[token]
	h.mu.Unlock()
	if !known {
		http.Error(writer, "地址无效", http.StatusForbidden)
		return
	}

	if rest == "" || strings.HasSuffix(rest, "/") {
		rest += "index.html"
	}
	clean, err := cleanRelativePath(rest)
	if err != nil {
		http.Error(writer, "地址无效", http.StatusForbidden)
		return
	}
	resolved, err := filepath.EvalSymlinks(filepath.Join(root, filepath.FromSlash(clean)))
	if err != nil {
		http.Error(writer, "文件不存在", http.StatusNotFound)
		return
	}
	if !withinRoot(root, resolved) {
		http.Error(writer, "文件不在工作区内", http.StatusForbidden)
		return
	}
	file, err := os.Open(resolved)
	if err != nil {
		http.Error(writer, "文件不存在", http.StatusNotFound)
		return
	}
	defer file.Close()
	stat, err := file.Stat()
	if err != nil || stat.IsDir() {
		http.Error(writer, "文件不存在", http.StatusNotFound)
		return
	}

	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	if contentType := localPageContentType(clean); contentType != "" {
		writer.Header().Set("Content-Type", contentType)
	}
	http.ServeContent(writer, request, filepath.Base(clean), stat.ModTime(), file)
}

// baseURL is called with h.mu held.
func (h *localPageHost) baseURL(token string) string {
	return "http://127.0.0.1:" + strconv.Itoa(h.port) + "/" + token + "/"
}

// splitLocalPagePath cuts the request path into the workspace token and the
// workspace relative part.
func splitLocalPagePath(urlPath string) (string, string, bool) {
	trimmed := strings.TrimPrefix(urlPath, "/")
	if trimmed == "" {
		return "", "", false
	}
	token, rest, found := strings.Cut(trimmed, "/")
	if token == "" {
		return "", "", false
	}
	if !found {
		return token, "", true
	}
	return token, rest, true
}

func withinRoot(root, resolved string) bool {
	relative, err := filepath.Rel(root, resolved)
	if err != nil {
		return false
	}
	return relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}

// localPageContentType returns the content type of one workspace file. The
// registry on Windows lacks several web types, so the common ones are fixed.
func localPageContentType(clean string) string {
	switch strings.ToLower(filepath.Ext(clean)) {
	case ".html", ".htm":
		return "text/html; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".json":
		return "application/json; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".txt", ".md":
		return "text/plain; charset=utf-8"
	}
	if detected := mime.TypeByExtension(filepath.Ext(clean)); detected != "" {
		return detected
	}
	return ""
}
