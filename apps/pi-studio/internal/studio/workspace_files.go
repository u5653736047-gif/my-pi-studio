package studio

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const (
	workspaceMaxGitFiles  = 50000
	workspaceMaxWalkFiles = 20000
	workspaceMaxFileBytes = 2 * 1024 * 1024
	binarySniffBytes      = 8000
)

// WorkspaceFiles lists the workspace files with paths relative to the
// workspace root and "/" as the separator.
type WorkspaceFiles struct {
	Root      string   `json:"root"`
	Git       bool     `json:"git"`
	Paths     []string `json:"paths"`
	Truncated bool     `json:"truncated"`
}

// WorkspaceFileContent is the text of one workspace file. Binary files and
// files beyond the size limit carry no text.
type WorkspaceFileContent struct {
	Path      string `json:"path"`
	Size      int64  `json:"size"`
	Text      string `json:"text"`
	Binary    bool   `json:"binary"`
	Truncated bool   `json:"truncated"`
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

// ReadWorkspaceFile reads one workspace file as text.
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
	info, err := os.Stat(absolute)
	if err != nil {
		return WorkspaceFileContent{}, err
	}
	if info.IsDir() {
		return WorkspaceFileContent{}, errors.New("只能查看文件")
	}
	text, binary, truncated, err := readTextFile(absolute, workspaceMaxFileBytes)
	if err != nil {
		return WorkspaceFileContent{}, err
	}
	return WorkspaceFileContent{
		Path:      clean,
		Size:      info.Size(),
		Text:      text,
		Binary:    binary,
		Truncated: truncated,
	}, nil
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
