package studio

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	gitStatusTimeout  = 15 * time.Second
	gitHistoryTimeout = 20 * time.Second
	gitDiffTimeout    = 15 * time.Second
	gitHistoryLimit   = 200
	gitMaxHistory     = 500
	gitMaxDiffBytes   = 512 * 1024
	gitMaxDiffLines   = 6000
)

// GitFileChange is one path reported by `git status`. IndexStatus is the
// staged letter and WorktreeStatus the unstaged letter of porcelain v2;
// "." means the side has no change.
type GitFileChange struct {
	Path           string `json:"path"`
	Original       string `json:"original,omitempty"`
	IndexStatus    string `json:"indexStatus"`
	WorktreeStatus string `json:"worktreeStatus"`
	Staged         bool   `json:"staged"`
	Unstaged       bool   `json:"unstaged"`
	Untracked      bool   `json:"untracked"`
	Unmerged       bool   `json:"unmerged,omitempty"`
	StagedAdded    int    `json:"stagedAdded"`
	StagedRemoved  int    `json:"stagedRemoved"`
	Added          int    `json:"added"`
	Removed        int    `json:"removed"`
	Binary         bool   `json:"binary,omitempty"`
}

// GitStatus is the working tree state of a workspace. Repository is false
// when the workspace is not inside a Git work tree.
type GitStatus struct {
	Repository bool            `json:"repository"`
	Root       string          `json:"root,omitempty"`
	Branch     string          `json:"branch,omitempty"`
	Detached   bool            `json:"detached,omitempty"`
	Upstream   string          `json:"upstream,omitempty"`
	Ahead      int             `json:"ahead"`
	Behind     int             `json:"behind"`
	Added      int             `json:"added"`
	Removed    int             `json:"removed"`
	Changes    []GitFileChange `json:"changes"`
}

// GitDiff is the unified diff of one path, either staged or unstaged.
type GitDiff struct {
	Path      string `json:"path"`
	Diff      string `json:"diff"`
	Truncated bool   `json:"truncated"`
	Binary    bool   `json:"binary"`
}

// GitRef is a ref pointing at a commit. Kind is head, branch, remote or tag.
type GitRef struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
}

// GitCommit is one commit of the history roadmap.
type GitCommit struct {
	Hash      string   `json:"hash"`
	ShortHash string   `json:"shortHash"`
	Parents   []string `json:"parents"`
	Author    string   `json:"author"`
	Date      string   `json:"date"`
	Subject   string   `json:"subject"`
	Refs      []GitRef `json:"refs,omitempty"`
}

// GitHistory is the commit list of a workspace, newest first.
type GitHistory struct {
	Repository bool        `json:"repository"`
	Branch     string      `json:"branch,omitempty"`
	Commits    []GitCommit `json:"commits"`
}

// GitCommitFile is one path a commit touched.
type GitCommitFile struct {
	Path     string `json:"path"`
	Original string `json:"original,omitempty"`
	Status   string `json:"status"`
}

type gitNumstat struct {
	added   int
	removed int
	binary  bool
}

type gitRepository struct {
	dir    string
	root   string
	prefix string
}

var gitCommitHashPattern = regexp.MustCompile(`^[0-9a-fA-F]{4,40}$`)

// GitStatus returns the working tree state of the workspace.
func (s *Service) GitStatus(projectPath string) (GitStatus, error) {
	repo, ok, err := openGitRepository(projectPath)
	if err != nil {
		return GitStatus{}, err
	}
	if !ok {
		return GitStatus{Repository: false, Changes: []GitFileChange{}}, nil
	}
	output, err := runGit(repo.root, gitStatusTimeout, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all")
	if err != nil {
		return GitStatus{}, err
	}
	parsed := parseGitStatusV2(output)
	stagedStats, err := gitNumstatFor(repo.root, true)
	if err != nil {
		return GitStatus{}, err
	}
	unstagedStats, err := gitNumstatFor(repo.root, false)
	if err != nil {
		return GitStatus{}, err
	}

	status := GitStatus{
		Repository: true,
		Root:       repo.root,
		Branch:     parsed.branch,
		Detached:   parsed.detached,
		Upstream:   parsed.upstream,
		Ahead:      parsed.ahead,
		Behind:     parsed.behind,
		Changes:    make([]GitFileChange, 0, len(parsed.changes)),
	}
	for _, change := range parsed.changes {
		path, inside := stripRepoPrefix(change.Path, repo.prefix)
		if !inside {
			continue
		}
		change.Path = path
		if change.Original != "" {
			if original, inside := stripRepoPrefix(change.Original, repo.prefix); inside {
				change.Original = original
			} else {
				change.Original = ""
			}
		}
		if change.Untracked {
			change.Added = countTextLines(filepath.Join(repo.dir, filepath.FromSlash(path)))
		} else {
			full := repo.prefix + path
			if stat, found := lookupNumstat(unstagedStats, full); found {
				change.Added, change.Removed, change.Binary = stat.added, stat.removed, stat.binary
			}
			if stat, found := lookupNumstat(stagedStats, full); found {
				change.StagedAdded, change.StagedRemoved = stat.added, stat.removed
				change.Binary = change.Binary || stat.binary
			}
		}
		status.Added += change.Added + change.StagedAdded
		status.Removed += change.Removed + change.StagedRemoved
		status.Changes = append(status.Changes, change)
	}
	return status, nil
}

// GitDiff returns the unified diff of one workspace path. Staged picks the
// index against HEAD; otherwise the working tree against the index.
func (s *Service) GitDiff(projectPath, path string, staged bool) (GitDiff, error) {
	repo, ok, err := openGitRepository(projectPath)
	if err != nil {
		return GitDiff{}, err
	}
	if !ok {
		return GitDiff{}, errors.New("当前工作区不是 Git 仓库")
	}
	clean, err := cleanRelativePath(path)
	if err != nil {
		return GitDiff{}, err
	}
	full := repo.prefix + clean

	untracked, err := runGit(repo.root, gitDiffTimeout, "ls-files", "-z", "--others", "--exclude-standard", "--", full)
	if err != nil {
		return GitDiff{}, err
	}
	if hasGitPath(untracked, full) {
		return untrackedFileDiff(repo.dir, clean)
	}

	args := []string{"diff", "--no-color", "--no-ext-diff"}
	if staged {
		args = append(args, "--cached")
	}
	args = append(args, "--", full)
	output, err := runGit(repo.root, gitDiffTimeout, args...)
	if err != nil {
		return GitDiff{}, err
	}
	diff := GitDiff{Path: clean, Binary: isBinaryDiff(output)}
	text, truncated := limitDiff(string(output))
	diff.Diff = text
	diff.Truncated = truncated
	return diff, nil
}

// GitHistory returns the commit roadmap of the workspace, newest first.
func (s *Service) GitHistory(projectPath string, limit int) (GitHistory, error) {
	repo, ok, err := openGitRepository(projectPath)
	if err != nil {
		return GitHistory{}, err
	}
	if !ok {
		return GitHistory{Repository: false, Commits: []GitCommit{}}, nil
	}
	if limit <= 0 {
		limit = gitHistoryLimit
	}
	if limit > gitMaxHistory {
		limit = gitMaxHistory
	}
	history := GitHistory{Repository: true, Commits: []GitCommit{}}
	if branch, err := runGit(repo.root, gitStatusTimeout, "rev-parse", "--abbrev-ref", "HEAD"); err == nil {
		name := strings.TrimSpace(string(branch))
		if name != "HEAD" {
			history.Branch = name
		}
	}
	output, err := runGit(repo.root, gitHistoryTimeout, "log", "--no-color", "--date-order",
		"-n", strconv.Itoa(limit), "--pretty=format:%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%s%x1f%D%x1e")
	if err != nil {
		// A repository without commits has no history yet.
		if strings.Contains(err.Error(), "does not have any commits yet") {
			return history, nil
		}
		return GitHistory{}, err
	}
	history.Commits = parseGitLog(output)
	return history, nil
}

// GitCommitFiles returns the paths one commit touched.
func (s *Service) GitCommitFiles(projectPath, hash string) ([]GitCommitFile, error) {
	repo, ok, err := openGitRepository(projectPath)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, errors.New("当前工作区不是 Git 仓库")
	}
	hash = strings.TrimSpace(hash)
	if !gitCommitHashPattern.MatchString(hash) {
		return nil, errors.New("提交标识无效")
	}
	output, err := runGit(repo.root, gitDiffTimeout, "show", "--no-color", "--format=", "-z", "--name-status", "--find-renames", hash)
	if err != nil {
		return nil, err
	}
	files := make([]GitCommitFile, 0, 16)
	for _, file := range parseGitNameStatus(output) {
		path, inside := stripRepoPrefix(file.Path, repo.prefix)
		if !inside {
			continue
		}
		file.Path = path
		if file.Original != "" {
			if original, inside := stripRepoPrefix(file.Original, repo.prefix); inside {
				file.Original = original
			} else {
				file.Original = ""
			}
		}
		files = append(files, file)
	}
	return files, nil
}

func openGitRepository(projectPath string) (gitRepository, bool, error) {
	dir, err := cleanDirectory(projectPath)
	if err != nil {
		return gitRepository{}, false, err
	}
	output, err := runGit(dir, gitStatusTimeout, "rev-parse", "--show-toplevel")
	if err != nil {
		if isGitUnavailable(err) || isNotARepository(err) {
			return gitRepository{}, false, nil
		}
		return gitRepository{}, false, err
	}
	root := filepath.Clean(filepath.FromSlash(strings.TrimSpace(string(output))))
	if resolved, err := filepath.EvalSymlinks(root); err == nil {
		root = resolved
	}
	workDir := dir
	if resolved, err := filepath.EvalSymlinks(dir); err == nil {
		workDir = resolved
	}
	repo := gitRepository{dir: dir, root: root}
	if !samePath(root, workDir) {
		relative, err := filepath.Rel(root, workDir)
		if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
			return gitRepository{}, false, nil
		}
		repo.prefix = filepath.ToSlash(relative) + "/"
	}
	return repo, true, nil
}

func runGit(dir string, timeout time.Duration, args ...string) ([]byte, error) {
	git, err := exec.LookPath("git")
	if err != nil {
		return nil, errGitUnavailable
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	full := append([]string{"-c", "core.quotepath=false", "-C", dir}, args...)
	cmd := exec.CommandContext(ctx, git, full...)
	cmd.Env = append(os.Environ(), "GIT_OPTIONAL_LOCKS=0", "GIT_TERMINAL_PROMPT=0")
	hideHostWindow(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctx.Err() == context.DeadlineExceeded {
			return nil, fmt.Errorf("git %s 超时", args[0])
		}
		message := strings.TrimSpace(stderr.String())
		if message == "" {
			message = err.Error()
		}
		return nil, fmt.Errorf("git %s 失败: %s", args[0], message)
	}
	return stdout.Bytes(), nil
}

var errGitUnavailable = errors.New("未找到 git，请先安装 Git")

func isGitUnavailable(err error) bool {
	return errors.Is(err, errGitUnavailable)
}

func isNotARepository(err error) bool {
	message := err.Error()
	return strings.Contains(message, "not a git repository") ||
		strings.Contains(message, "does not appear to be a git repository")
}

type gitStatusFields struct {
	branch   string
	detached bool
	upstream string
	ahead    int
	behind   int
	changes  []GitFileChange
}

func parseGitStatusV2(output []byte) gitStatusFields {
	fields := gitStatusFields{changes: []GitFileChange{}}
	records := bytes.Split(output, []byte{0})
	for index := 0; index < len(records); index++ {
		record := string(records[index])
		if record == "" {
			continue
		}
		switch {
		case strings.HasPrefix(record, "# "):
			header := record[2:]
			switch {
			case strings.HasPrefix(header, "branch.head "):
				head := strings.TrimSpace(header[len("branch.head "):])
				if head == "(detached)" {
					fields.detached = true
				} else {
					fields.branch = head
				}
			case strings.HasPrefix(header, "branch.upstream "):
				fields.upstream = strings.TrimSpace(header[len("branch.upstream "):])
			case strings.HasPrefix(header, "branch.ab "):
				for _, item := range strings.Fields(header[len("branch.ab "):]) {
					if len(item) < 2 {
						continue
					}
					value, err := strconv.Atoi(item[1:])
					if err != nil {
						continue
					}
					switch item[0] {
					case '+':
						fields.ahead = value
					case '-':
						fields.behind = value
					}
				}
			}
		case strings.HasPrefix(record, "1 "):
			parts := strings.SplitN(record, " ", 9)
			if len(parts) < 9 {
				continue
			}
			fields.changes = append(fields.changes, newGitFileChange(parts[1], parts[8], "", false))
		case strings.HasPrefix(record, "2 "):
			parts := strings.SplitN(record, " ", 10)
			if len(parts) < 10 {
				continue
			}
			original := ""
			if index+1 < len(records) {
				original = string(records[index+1])
				index++
			}
			fields.changes = append(fields.changes, newGitFileChange(parts[1], parts[9], original, false))
		case strings.HasPrefix(record, "u "):
			parts := strings.SplitN(record, " ", 11)
			if len(parts) < 11 {
				continue
			}
			fields.changes = append(fields.changes, newGitFileChange(parts[1], parts[10], "", true))
		case strings.HasPrefix(record, "? "):
			fields.changes = append(fields.changes, GitFileChange{
				Path:           record[2:],
				IndexStatus:    ".",
				WorktreeStatus: "?",
				Untracked:      true,
			})
		}
	}
	return fields
}

func newGitFileChange(xy, path, original string, unmerged bool) GitFileChange {
	if len(xy) < 2 {
		xy = ".."
	}
	change := GitFileChange{
		Path:           path,
		Original:       original,
		IndexStatus:    xy[:1],
		WorktreeStatus: xy[1:2],
		Unmerged:       unmerged,
	}
	if unmerged {
		change.Unstaged = true
		return change
	}
	change.Staged = change.IndexStatus != "." && change.IndexStatus != "?"
	change.Unstaged = change.WorktreeStatus != "." && change.WorktreeStatus != "?"
	return change
}

func gitNumstatFor(root string, staged bool) (map[string]gitNumstat, error) {
	args := []string{"diff", "--no-color", "--no-ext-diff", "--numstat", "-z"}
	if staged {
		args = append(args, "--cached")
	}
	output, err := runGit(root, gitStatusTimeout, args...)
	if err != nil {
		return nil, err
	}
	return parseGitNumstat(output), nil
}

func parseGitNumstat(output []byte) map[string]gitNumstat {
	stats := map[string]gitNumstat{}
	records := bytes.Split(output, []byte{0})
	for index := 0; index < len(records); index++ {
		record := string(records[index])
		if record == "" {
			continue
		}
		parts := strings.SplitN(record, "\t", 3)
		if len(parts) < 3 {
			continue
		}
		stat := gitNumstat{}
		if parts[0] == "-" || parts[1] == "-" {
			stat.binary = true
		} else {
			stat.added, _ = strconv.Atoi(parts[0])
			stat.removed, _ = strconv.Atoi(parts[1])
		}
		path := parts[2]
		if path == "" {
			// Renames and copies list the source and the target as the next
			// two NUL-terminated records.
			if index+2 >= len(records) {
				break
			}
			path = string(records[index+2])
			index += 2
		}
		if path != "" {
			stats[path] = stat
		}
	}
	return stats
}

func lookupNumstat(stats map[string]gitNumstat, path string) (gitNumstat, bool) {
	if stat, ok := stats[path]; ok {
		return stat, true
	}
	for name, stat := range stats {
		if strings.EqualFold(name, path) {
			return stat, true
		}
	}
	return gitNumstat{}, false
}

func hasGitPath(output []byte, path string) bool {
	for _, record := range bytes.Split(output, []byte{0}) {
		if len(record) == 0 {
			continue
		}
		if string(record) == path || strings.EqualFold(string(record), path) {
			return true
		}
	}
	return false
}

func parseGitLog(output []byte) []GitCommit {
	commits := []GitCommit{}
	for _, record := range bytes.Split(output, []byte{0x1e}) {
		text := strings.TrimLeft(string(record), "\r\n")
		if text == "" {
			continue
		}
		parts := strings.Split(text, "\x1f")
		if len(parts) < 7 {
			continue
		}
		commit := GitCommit{
			Hash:      parts[0],
			ShortHash: parts[1],
			Author:    parts[3],
			Date:      parts[4],
			Subject:   parts[5],
			Refs:      parseGitRefs(parts[6]),
		}
		if parents := strings.Fields(parts[2]); len(parents) > 0 {
			commit.Parents = parents
		} else {
			commit.Parents = []string{}
		}
		commits = append(commits, commit)
	}
	return commits
}

func parseGitRefs(decorations string) []GitRef {
	refs := []GitRef{}
	for _, item := range strings.Split(decorations, ",") {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		switch {
		case strings.HasPrefix(item, "HEAD -> "):
			refs = append(refs, GitRef{Name: strings.TrimSpace(item[len("HEAD -> "):]), Kind: "head"})
		case item == "HEAD":
			refs = append(refs, GitRef{Name: "HEAD", Kind: "head"})
		case strings.HasPrefix(item, "tag: "):
			refs = append(refs, GitRef{Name: strings.TrimSpace(item[len("tag: "):]), Kind: "tag"})
		case strings.Contains(item, "/"):
			refs = append(refs, GitRef{Name: item, Kind: "remote"})
		default:
			refs = append(refs, GitRef{Name: item, Kind: "branch"})
		}
	}
	return refs
}

func parseGitNameStatus(output []byte) []GitCommitFile {
	files := []GitCommitFile{}
	records := bytes.Split(output, []byte{0})
	for index := 0; index < len(records); index++ {
		status := string(records[index])
		if status == "" {
			continue
		}
		if index+1 >= len(records) {
			break
		}
		file := GitCommitFile{Status: status[:1], Path: string(records[index+1])}
		index++
		if (file.Status == "R" || file.Status == "C") && index+1 < len(records) {
			file.Original = file.Path
			file.Path = string(records[index+1])
			index++
		}
		if file.Path == "" {
			continue
		}
		files = append(files, file)
	}
	return files
}

func stripRepoPrefix(path, prefix string) (string, bool) {
	if prefix == "" {
		return path, true
	}
	if len(path) <= len(prefix) || !strings.EqualFold(path[:len(prefix)], prefix) {
		return "", false
	}
	return path[len(prefix):], true
}

func isBinaryDiff(output []byte) bool {
	return bytes.Contains(output, []byte("\nBinary files ")) ||
		bytes.HasPrefix(output, []byte("Binary files ")) ||
		bytes.Contains(output, []byte("\nGIT binary patch"))
}

func limitDiff(text string) (string, bool) {
	truncated := false
	if len(text) > gitMaxDiffBytes {
		text = text[:gitMaxDiffBytes]
		if cut := strings.LastIndexByte(text, '\n'); cut > 0 {
			text = text[:cut+1]
		}
		truncated = true
	}
	if lines := strings.Count(text, "\n"); lines > gitMaxDiffLines {
		parts := strings.SplitAfter(text, "\n")
		text = strings.Join(parts[:gitMaxDiffLines], "")
		truncated = true
	}
	return text, truncated
}

func untrackedFileDiff(dir, path string) (GitDiff, error) {
	absolute := filepath.Join(dir, filepath.FromSlash(path))
	info, err := os.Stat(absolute)
	if err != nil {
		return GitDiff{}, err
	}
	if info.IsDir() {
		return GitDiff{}, errors.New("只能查看文件的差异")
	}
	content, binary, truncated, err := readTextFile(absolute, gitMaxDiffBytes)
	if err != nil {
		return GitDiff{}, err
	}
	if binary {
		return GitDiff{Path: path, Binary: true}, nil
	}
	lines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	if len(lines) > gitMaxDiffLines {
		lines = lines[:gitMaxDiffLines]
		truncated = true
	}
	var builder strings.Builder
	fmt.Fprintf(&builder, "--- /dev/null\n+++ b/%s\n@@ -0,0 +1,%d @@\n", path, len(lines))
	for _, line := range lines {
		builder.WriteString("+")
		builder.WriteString(line)
		builder.WriteString("\n")
	}
	return GitDiff{Path: path, Diff: builder.String(), Truncated: truncated}, nil
}

func countTextLines(path string) int {
	file, err := os.Open(path)
	if err != nil {
		return 0
	}
	defer file.Close()
	data := make([]byte, 1<<20)
	read, err := file.Read(data)
	if err != nil && read == 0 {
		return 0
	}
	data = data[:read]
	if bytes.IndexByte(data, 0) >= 0 {
		return 0
	}
	count := 0
	for _, value := range data {
		if value == '\n' {
			count++
		}
	}
	if len(data) > 0 && data[len(data)-1] != '\n' {
		count++
	}
	return count
}
