package studio

import (
	"bytes"
	"encoding/base64"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const (
	workspaceMaxGitFiles   = 50000
	workspaceMaxWalkFiles  = 20000
	workspaceMaxFileBytes  = 2 * 1024 * 1024
	workspaceMaxImageBytes = 16 * 1024 * 1024
	binarySniffBytes       = 8000
)

// WorkspaceFiles lists the workspace files with paths relative to the
// workspace root and "/" as the separator.
type WorkspaceFiles struct {
	Root      string   `json:"root"`
	Git       bool     `json:"git"`
	Paths     []string `json:"paths"`
	Truncated bool     `json:"truncated"`
}

// WorkspaceImage is one image file the file panel can show.
type WorkspaceImage struct {
	MIME string `json:"mime"`
	// Data is the base64 of the file bytes, empty when the file is over the size limit.
	Data string `json:"data"`
}

// WorkspaceFileContent is the text of one workspace file. Binary files and
// files beyond the size limit carry no text. Raster images carry Image
// instead of text; SVG stays on the text path.
type WorkspaceFileContent struct {
	Path      string `json:"path"`
	Size      int64  `json:"size"`
	Text      string `json:"text"`
	Binary    bool   `json:"binary"`
	Truncated bool   `json:"truncated"`
	// ModTime is the modification time in Unix milliseconds. A write passes
	// it back to detect a file that changed on disk in the meantime.
	ModTime int64           `json:"modTime"`
	Image   *WorkspaceImage `json:"image,omitempty"`
}

// workspaceImageMIME maps an image extension to its MIME type. SVG is not
// listed: the file panel renders it from text.
var workspaceImageMIME = map[string]string{
	".avif": "image/avif",
	".bmp":  "image/bmp",
	".gif":  "image/gif",
	".ico":  "image/x-icon",
	".jpeg": "image/jpeg",
	".jpg":  "image/jpeg",
	".png":  "image/png",
	".webp": "image/webp",
}

var workspaceIgnoredDirs = map[string]bool{
	".git":         true,
	".cache":       true,
	".next":        true,
	".nuxt":        true,
	".turbo":       true,
	".venv":        true,
	"__pycache__":  true,
	"build":        true,
	"coverage":     true,
	"dist":         true,
	"node_modules": true,
	"out":          true,
	"target":       true,
	"venv":         true,
}

// ListWorkspaceFiles lists the files of the workspace. In a Git work tree it
// lists tracked files and untracked files that are not ignored.
func (s *Service) ListWorkspaceFiles(projectPath string) (WorkspaceFiles, error) {
	dir, err := cleanDirectory(projectPath)
	if err != nil {
		return WorkspaceFiles{}, err
	}
	files := WorkspaceFiles{Root: dir, Paths: []string{}}

	if _, ok, repoErr := openGitRepository(dir); repoErr == nil && ok {
		output, err := runGit(dir, gitHistoryTimeout, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
		if err != nil {
			return WorkspaceFiles{}, err
		}
		files.Git = true
		seen := map[string]bool{}
		for _, record := range bytes.Split(output, []byte{0}) {
			path := string(record)
			if path == "" || seen[path] {
				continue
			}
			seen[path] = true
			files.Paths = append(files.Paths, path)
			if len(files.Paths) >= workspaceMaxGitFiles {
				files.Truncated = true
				break
			}
		}
		sort.Strings(files.Paths)
		return files, nil
	}

	err = filepath.WalkDir(dir, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if entry.IsDir() {
			if path != dir && workspaceIgnoredDirs[entry.Name()] {
				return filepath.SkipDir
			}
			return nil
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		relative, err := filepath.Rel(dir, path)
		if err != nil {
			return nil
		}
		files.Paths = append(files.Paths, filepath.ToSlash(relative))
		if len(files.Paths) >= workspaceMaxWalkFiles {
			files.Truncated = true
			return filepath.SkipAll
		}
		return nil
	})
	if err != nil {
		return WorkspaceFiles{}, err
	}
	sort.Strings(files.Paths)
	return files, nil
}

// ReadWorkspaceFile reads one workspace file as text, or as base64 when it
// is a raster image.
func (s *Service) ReadWorkspaceFile(projectPath, path string) (WorkspaceFileContent, error) {
	dir, err := cleanDirectory(projectPath)
	if err != nil {
		return WorkspaceFileContent{}, err
	}
	clean, err := cleanRelativePath(path)
	if err != nil {
		return WorkspaceFileContent{}, err
	}
	absolute, err := resolveInsideProject(dir, clean)
	if err != nil {
		return WorkspaceFileContent{}, err
	}
	return readFileContent(absolute, clean, workspaceMaxImageBytes)
}

// ReadExternalFile reads one file the user picked in a system dialog as
// text, or as base64 when it is a raster image. The file may live outside
// the workspace, so no containment check runs: the user chose it on purpose.
func (s *Service) ReadExternalFile(path string) (WorkspaceFileContent, error) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return WorkspaceFileContent{}, errors.New("文件路径无效")
	}
	if !filepath.IsAbs(trimmed) {
		return WorkspaceFileContent{}, errors.New("文件路径必须是绝对路径")
	}
	absolute := filepath.Clean(trimmed)
	return readFileContent(absolute, absolute, workspaceMaxImageBytes)
}

// cleanRelativePath validates a workspace-relative path with "/" separators.
func cleanRelativePath(path string) (string, error) {
	trimmed := strings.TrimSpace(strings.ReplaceAll(path, "\\", "/"))
	if trimmed == "" || strings.ContainsRune(trimmed, 0) {
		return "", errors.New("文件路径无效")
	}
	segments := strings.Split(trimmed, "/")
	cleaned := make([]string, 0, len(segments))
	for _, segment := range segments {
		if segment == "" || segment == "." || segment == ".." || strings.Contains(segment, ":") {
			return "", errors.New("文件路径无效")
		}
		cleaned = append(cleaned, segment)
	}
	return strings.Join(cleaned, "/"), nil
}

// resolveInsideProject joins the path to the project and rejects anything
// that leaves the project through links.
func resolveInsideProject(root, clean string) (string, error) {
	absolute := filepath.Join(root, filepath.FromSlash(clean))
	resolvedRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(absolute)
	if err != nil {
		return "", err
	}
	relative, err := filepath.Rel(resolvedRoot, resolved)
	if err != nil || relative == "." || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return "", errors.New("文件不在工作区内")
	}
	return absolute, nil
}

// WorkspaceFileWrite is the result of writing one workspace file. Conflict is
// true when the file changed on disk after the caller read it; nothing is
// written in that case.
type WorkspaceFileWrite struct {
	Path     string `json:"path"`
	Size     int64  `json:"size"`
	ModTime  int64  `json:"modTime"`
	Conflict bool   `json:"conflict"`
}

// WriteWorkspaceFile replaces the text of one workspace file. expectedSize and
// expectedModTime come from the read that filled the editor: a mismatch
// reports a conflict and leaves the file alone. The bytes are written as
// given, so the caller keeps the line endings it read.
func (s *Service) WriteWorkspaceFile(projectPath, path, text string, expectedSize, expectedModTime int64) (WorkspaceFileWrite, error) {
	dir, err := cleanDirectory(projectPath)
	if err != nil {
		return WorkspaceFileWrite{}, err
	}
	clean, err := cleanRelativePath(path)
	if err != nil {
		return WorkspaceFileWrite{}, err
	}
	absolute, err := resolveInsideProject(dir, clean)
	if err != nil {
		return WorkspaceFileWrite{}, err
	}
	data := []byte(text)
	if len(data) > workspaceMaxFileBytes {
		return WorkspaceFileWrite{}, errors.New("文件过大，无法保存")
	}
	if bytes.IndexByte(data, 0) >= 0 {
		return WorkspaceFileWrite{}, errors.New("内容包含空字节，无法保存")
	}
	info, err := os.Stat(absolute)
	if err != nil {
		return WorkspaceFileWrite{}, err
	}
	if info.IsDir() {
		return WorkspaceFileWrite{}, errors.New("只能保存文件")
	}
	if info.Size() > workspaceMaxFileBytes {
		return WorkspaceFileWrite{}, errors.New("文件过大，无法保存")
	}
	current := modTimeMillis(info)
	if info.Size() != expectedSize || current != expectedModTime {
		return WorkspaceFileWrite{Path: clean, Size: info.Size(), ModTime: current, Conflict: true}, nil
	}
	// Write through a link so the link itself survives the replace.
	target := absolute
	if resolved, err := filepath.EvalSymlinks(absolute); err == nil {
		target = resolved
	}
	if err := writeFileAtomic(target, data, info.Mode().Perm()); err != nil {
		return WorkspaceFileWrite{}, err
	}
	written, err := os.Stat(target)
	if err != nil {
		return WorkspaceFileWrite{}, err
	}
	return WorkspaceFileWrite{Path: clean, Size: written.Size(), ModTime: modTimeMillis(written)}, nil
}

func modTimeMillis(info os.FileInfo) int64 {
	return info.ModTime().UnixMilli()
}

// readFileContent reads one file for the file panel. A raster image carries
// its bytes as base64, or no bytes at all when it is over maxImageBytes; every
// other file goes through the text path.
func readFileContent(absolute, displayPath string, maxImageBytes int) (WorkspaceFileContent, error) {
	info, err := os.Stat(absolute)
	if err != nil {
		return WorkspaceFileContent{}, err
	}
	if info.IsDir() {
		return WorkspaceFileContent{}, errors.New("只能查看文件")
	}
	content := WorkspaceFileContent{
		Path:    displayPath,
		Size:    info.Size(),
		ModTime: modTimeMillis(info),
	}
	if mime, ok := workspaceImageMIME[strings.ToLower(filepath.Ext(absolute))]; ok {
		image := &WorkspaceImage{MIME: mime}
		if info.Size() <= int64(maxImageBytes) {
			data, err := os.ReadFile(absolute)
			if err != nil {
				return WorkspaceFileContent{}, err
			}
			image.Data = base64.StdEncoding.EncodeToString(data)
		}
		content.Binary = true
		content.Image = image
		return content, nil
	}
	text, binary, truncated, err := readTextFile(absolute, workspaceMaxFileBytes)
	if err != nil {
		return WorkspaceFileContent{}, err
	}
	content.Text = text
	content.Binary = binary
	content.Truncated = truncated
	return content, nil
}

func readTextFile(path string, limit int) (string, bool, bool, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", false, false, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, int64(limit)+1))
	if err != nil {
		return "", false, false, err
	}
	truncated := len(data) > limit
	if truncated {
		data = data[:limit]
	}
	sniff := data
	if len(sniff) > binarySniffBytes {
		sniff = sniff[:binarySniffBytes]
	}
	if bytes.IndexByte(sniff, 0) >= 0 {
		return "", true, truncated, nil
	}
	return string(data), false, truncated, nil
}
