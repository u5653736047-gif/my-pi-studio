package studio

import (
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseGitStatusV2(t *testing.T) {
	record := func(text string) string { return text + "\x00" }
	output := record("# branch.oid 1a2b3c") +
		record("# branch.head main") +
		record("# branch.upstream origin/main") +
		record("# branch.ab +2 -3") +
		record("1 M. N... 100644 100644 100644 aaa bbb src/app.ts") +
		record("1 .M N... 100644 100644 100644 aaa bbb src/lib.ts") +
		record("2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts") +
		record("old name.ts") +
		record("u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict.ts") +
		record("? notes.md")

	fields := parseGitStatusV2([]byte(output))
	if fields.branch != "main" || fields.detached || fields.upstream != "origin/main" {
		t.Fatalf("branch fields: %+v", fields)
	}
	if fields.ahead != 2 || fields.behind != 3 {
		t.Fatalf("ahead/behind = %d/%d, want 2/3", fields.ahead, fields.behind)
	}
	if len(fields.changes) != 5 {
		t.Fatalf("changes = %d, want 5: %+v", len(fields.changes), fields.changes)
	}
	staged := fields.changes[0]
	if staged.Path != "src/app.ts" || !staged.Staged || staged.Unstaged || staged.IndexStatus != "M" || staged.WorktreeStatus != "." {
		t.Fatalf("staged change: %+v", staged)
	}
	unstaged := fields.changes[1]
	if unstaged.Path != "src/lib.ts" || unstaged.Staged || !unstaged.Unstaged || unstaged.WorktreeStatus != "M" {
		t.Fatalf("unstaged change: %+v", unstaged)
	}
	renamed := fields.changes[2]
	if renamed.Path != "new name.ts" || renamed.Original != "old name.ts" || !renamed.Staged {
		t.Fatalf("renamed change: %+v", renamed)
	}
	unmerged := fields.changes[3]
	if unmerged.Path != "conflict.ts" || !unmerged.Unmerged || !unmerged.Unstaged || unmerged.Staged {
		t.Fatalf("unmerged change: %+v", unmerged)
	}
	untracked := fields.changes[4]
	if untracked.Path != "notes.md" || !untracked.Untracked || untracked.Staged || untracked.Unstaged {
		t.Fatalf("untracked change: %+v", untracked)
	}
}

func TestParseGitStatusV2Detached(t *testing.T) {
	fields := parseGitStatusV2([]byte("# branch.oid 1a2b3c\x00# branch.head (detached)\x00"))
	if !fields.detached || fields.branch != "" {
		t.Fatalf("detached head: %+v", fields)
	}
}

func TestParseGitNumstat(t *testing.T) {
	output := "3\t1\tsrc/app.ts\x00" +
		"-\t-\tassets/logo.png\x00" +
		"5\t2\t\x00old name.ts\x00new name.ts\x00"
	stats := parseGitNumstat([]byte(output))
	if len(stats) != 3 {
		t.Fatalf("stats = %d, want 3: %+v", len(stats), stats)
	}
	if stat := stats["src/app.ts"]; stat.added != 3 || stat.removed != 1 || stat.binary {
		t.Fatalf("app stats: %+v", stat)
	}
	if stat := stats["assets/logo.png"]; !stat.binary {
		t.Fatalf("binary stats: %+v", stat)
	}
	if stat := stats["new name.ts"]; stat.added != 5 || stat.removed != 2 {
		t.Fatalf("rename stats: %+v", stat)
	}
}

func TestParseGitLog(t *testing.T) {
	output := "aaaa\x1faaaa1\x1fbbbb cccc\x1fPi\x1f2026-01-02T03:04:05+08:00\x1f合并分支\x1fHEAD -> main, origin/main, tag: v1.0\x1e" +
		"\nbbbb\x1fbbbb1\x1f\x1fPi\x1f2026-01-01T03:04:05+08:00\x1f初始提交\x1f\x1e"
	commits := parseGitLog([]byte(output))
	if len(commits) != 2 {
		t.Fatalf("commits = %d, want 2: %+v", len(commits), commits)
	}
	merge := commits[0]
	if merge.Hash != "aaaa" || merge.ShortHash != "aaaa1" || len(merge.Parents) != 2 || merge.Subject != "合并分支" {
		t.Fatalf("merge commit: %+v", merge)
	}
	if len(merge.Refs) != 3 || merge.Refs[0].Kind != "head" || merge.Refs[0].Name != "main" ||
		merge.Refs[1].Kind != "remote" || merge.Refs[2].Kind != "tag" || merge.Refs[2].Name != "v1.0" {
		t.Fatalf("refs: %+v", merge.Refs)
	}
	root := commits[1]
	if root.Hash != "bbbb" || len(root.Parents) != 0 || len(root.Refs) != 0 {
		t.Fatalf("root commit: %+v", root)
	}
}

func TestParseGitNameStatus(t *testing.T) {
	output := "M\x00src/app.ts\x00A\x00src/new.ts\x00R100\x00old.ts\x00new.ts\x00"
	files := parseGitNameStatus([]byte(output))
	if len(files) != 3 {
		t.Fatalf("files = %d, want 3: %+v", len(files), files)
	}
	if files[0].Path != "src/app.ts" || files[0].Status != "M" {
		t.Fatalf("modified file: %+v", files[0])
	}
	if files[2].Path != "new.ts" || files[2].Original != "old.ts" || files[2].Status != "R" {
		t.Fatalf("renamed file: %+v", files[2])
	}
}

func TestStripRepoPrefix(t *testing.T) {
	if path, ok := stripRepoPrefix("apps/pi-studio/main.go", "apps/pi-studio/"); !ok || path != "main.go" {
		t.Fatalf("prefixed path = %q, %v", path, ok)
	}
	if _, ok := stripRepoPrefix("apps/other/main.go", "apps/pi-studio/"); ok {
		t.Fatal("path outside the workspace was accepted")
	}
	if path, ok := stripRepoPrefix("main.go", ""); !ok || path != "main.go" {
		t.Fatalf("root path = %q, %v", path, ok)
	}
}

func TestLimitDiff(t *testing.T) {
	text, truncated := limitDiff("a\nb\nc\n")
	if text != "a\nb\nc\n" || truncated {
		t.Fatalf("short diff = %q, %v", text, truncated)
	}
	long := strings.Repeat("0123456789\n", gitMaxDiffLines+10)
	text, truncated = limitDiff(long)
	if !truncated || strings.Count(text, "\n") != gitMaxDiffLines {
		t.Fatalf("long diff truncated = %v, lines = %d", truncated, strings.Count(text, "\n"))
	}
}

func TestGitStatusOutsideRepository(t *testing.T) {
	service := &Service{}
	status, err := service.GitStatus(t.TempDir())
	if err != nil {
		t.Fatalf("status outside a repository: %v", err)
	}
	if status.Repository || status.Changes == nil || len(status.Changes) != 0 {
		t.Fatalf("status outside a repository: %+v", status)
	}
	files, err := service.ListWorkspaceFiles(t.TempDir())
	if err != nil || files.Git || files.Paths == nil {
		t.Fatalf("files outside a repository: %+v, %v", files, err)
	}
	history, err := service.GitHistory(t.TempDir(), 10)
	if err != nil || history.Repository || history.Commits == nil {
		t.Fatalf("history outside a repository: %+v, %v", history, err)
	}
}

func TestGitWorkspaceEndToEnd(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not on PATH")
	}
	root := t.TempDir()
	runTestGit(t, root, "init", "-q")
	writeTestFile(t, filepath.Join(root, "tracked.txt"), "one\ntwo\nthree\n")
	writeTestFile(t, filepath.Join(root, "staged.txt"), "staged\n")
	runTestGit(t, root, "add", "tracked.txt")
	runTestGit(t, root, "commit", "-q", "-m", "初始提交")
	runTestGit(t, root, "add", "staged.txt")
	writeTestFile(t, filepath.Join(root, "tracked.txt"), "one\ntwo changed\nthree\nfour\n")
	writeTestFile(t, filepath.Join(root, "untracked.txt"), "new\nlines\n")

	service := &Service{}
	status, err := service.GitStatus(root)
	if err != nil {
		t.Fatalf("status: %v", err)
	}
	if !status.Repository || status.Branch == "" || status.Detached {
		t.Fatalf("repository status: %+v", status)
	}
	byPath := map[string]GitFileChange{}
	for _, change := range status.Changes {
		byPath[change.Path] = change
	}
	tracked, ok := byPath["tracked.txt"]
	if !ok || !tracked.Unstaged || tracked.Staged || tracked.Added != 2 || tracked.Removed != 1 {
		t.Fatalf("unstaged change: %+v", tracked)
	}
	staged, ok := byPath["staged.txt"]
	if !ok || !staged.Staged || staged.Unstaged || staged.StagedAdded != 1 || staged.IndexStatus != "A" {
		t.Fatalf("staged change: %+v", staged)
	}
	untracked, ok := byPath["untracked.txt"]
	if !ok || !untracked.Untracked || untracked.Added != 2 {
		t.Fatalf("untracked change: %+v", untracked)
	}
	if status.Added != 5 || status.Removed != 1 {
		t.Fatalf("totals = +%d -%d, want +5 -1", status.Added, status.Removed)
	}

	diff, err := service.GitDiff(root, "tracked.txt", false)
	if err != nil || diff.Binary || !strings.Contains(diff.Diff, "+two changed") || !strings.Contains(diff.Diff, "-two") {
		t.Fatalf("unstaged diff: %+v, %v", diff, err)
	}
	stagedDiff, err := service.GitDiff(root, "staged.txt", true)
	if err != nil || !strings.Contains(stagedDiff.Diff, "+staged") {
		t.Fatalf("staged diff: %+v, %v", stagedDiff, err)
	}
	untrackedDiff, err := service.GitDiff(root, "untracked.txt", false)
	if err != nil || !strings.Contains(untrackedDiff.Diff, "@@ -0,0 +1,2 @@") || !strings.Contains(untrackedDiff.Diff, "+lines") {
		t.Fatalf("untracked diff: %+v, %v", untrackedDiff, err)
	}
	if _, err := service.GitDiff(root, "../outside.txt", false); err == nil {
		t.Fatal("path outside the workspace was accepted")
	}

	history, err := service.GitHistory(root, 50)
	if err != nil || !history.Repository || len(history.Commits) != 1 || history.Commits[0].Subject != "初始提交" {
		t.Fatalf("history: %+v, %v", history, err)
	}
	commitFiles, err := service.GitCommitFiles(root, history.Commits[0].Hash)
	if err != nil || len(commitFiles) != 1 || commitFiles[0].Path != "tracked.txt" || commitFiles[0].Status != "A" {
		t.Fatalf("commit files: %+v, %v", commitFiles, err)
	}
	if _, err := service.GitCommitFiles(root, "not-a-hash"); err == nil {
		t.Fatal("invalid commit hash was accepted")
	}

	files, err := service.ListWorkspaceFiles(root)
	if err != nil || !files.Git {
		t.Fatalf("workspace files: %+v, %v", files, err)
	}
	if strings.Join(files.Paths, ",") != "staged.txt,tracked.txt,untracked.txt" {
		t.Fatalf("workspace paths: %v", files.Paths)
	}
	content, err := service.ReadWorkspaceFile(root, "tracked.txt")
	if err != nil || content.Binary || content.Text != "one\ntwo changed\nthree\nfour\n" || content.Size == 0 {
		t.Fatalf("file content: %+v, %v", content, err)
	}
}

func TestWorkspaceFilesOutsideRepository(t *testing.T) {
	root := t.TempDir()
	writeTestFile(t, filepath.Join(root, "src", "main.ts"), "export {}\n")
	writeTestFile(t, filepath.Join(root, "node_modules", "pkg", "index.js"), "module.exports = {}\n")
	writeTestFile(t, filepath.Join(root, "README.md"), "# 标题\n")

	service := &Service{}
	files, err := service.ListWorkspaceFiles(root)
	if err != nil {
		t.Fatalf("list files: %v", err)
	}
	if files.Git || strings.Join(files.Paths, ",") != "README.md,src/main.ts" {
		t.Fatalf("paths: %v", files.Paths)
	}
	content, err := service.ReadWorkspaceFile(root, "src/main.ts")
	if err != nil || content.Text != "export {}\n" || content.Path != "src/main.ts" {
		t.Fatalf("file content: %+v, %v", content, err)
	}
	if _, err := service.ReadWorkspaceFile(root, "../outside.txt"); err == nil {
		t.Fatal("path outside the workspace was accepted")
	}
	if _, err := service.ReadWorkspaceFile(root, "src"); err == nil {
		t.Fatal("directory was accepted as a file")
	}
}

func TestCleanRelativePath(t *testing.T) {
	for _, input := range []string{"src/app.ts", "src\\app.ts", " src/app.ts "} {
		if clean, err := cleanRelativePath(input); err != nil || clean != "src/app.ts" {
			t.Fatalf("cleanRelativePath(%q) = %q, %v", input, clean, err)
		}
	}
	for _, input := range []string{"", "..", "../x", "src/../x", "/etc/passwd", "C:/Windows", "src//x", "src/"} {
		if _, err := cleanRelativePath(input); err == nil {
			t.Fatalf("cleanRelativePath(%q) accepted an invalid path", input)
		}
	}
}

func TestReadTextFile(t *testing.T) {
	root := t.TempDir()
	binaryPath := filepath.Join(root, "binary.bin")
	if err := os.WriteFile(binaryPath, []byte{'a', 0, 'b'}, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, binary, _, err := readTextFile(binaryPath, 1024); err != nil || !binary {
		t.Fatalf("binary detection: %v, %v", binary, err)
	}
	textPath := filepath.Join(root, "text.txt")
	if err := os.WriteFile(textPath, []byte("hello\nworld\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	text, binary, truncated, err := readTextFile(textPath, 5)
	if err != nil || binary || !truncated || text != "hello" {
		t.Fatalf("truncated read = %q, %v, %v, %v", text, binary, truncated, err)
	}
}

func TestFrameAllowed(t *testing.T) {
	cases := []struct {
		name    string
		header  http.Header
		allowed bool
	}{
		{name: "none", header: http.Header{}, allowed: true},
		{name: "deny", header: http.Header{"X-Frame-Options": []string{"DENY"}}, allowed: false},
		{name: "sameorigin", header: http.Header{"X-Frame-Options": []string{"sameorigin"}}, allowed: false},
		{name: "csp self", header: http.Header{"Content-Security-Policy": []string{"default-src 'self'; frame-ancestors 'self'"}}, allowed: false},
		{name: "csp none", header: http.Header{"Content-Security-Policy": []string{"frame-ancestors 'none'"}}, allowed: false},
		{name: "csp any", header: http.Header{"Content-Security-Policy": []string{"frame-ancestors https://example.com"}}, allowed: true},
	}
	for _, testCase := range cases {
		allowed, reason := frameAllowed(testCase.header)
		if allowed != testCase.allowed {
			t.Fatalf("%s: allowed = %v, want %v (%s)", testCase.name, allowed, testCase.allowed, reason)
		}
		if !allowed && reason == "" {
			t.Fatalf("%s: blocked without a reason", testCase.name)
		}
	}
}

func TestCleanBrowserURL(t *testing.T) {
	if target, err := cleanBrowserURL(" https://example.com/a?b=1 "); err != nil || target != "https://example.com/a?b=1" {
		t.Fatalf("clean url = %q, %v", target, err)
	}
	for _, input := range []string{"", "example.com", "file:///C:/Windows", "javascript:alert(1)", "https://"} {
		if _, err := cleanBrowserURL(input); err == nil {
			t.Fatalf("cleanBrowserURL(%q) accepted an unsupported address", input)
		}
	}
}

func runTestGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	full := append([]string{
		"-c", "user.name=Pi Studio Test",
		"-c", "user.email=test@example.com",
		"-c", "commit.gpgsign=false",
		"-c", "core.autocrlf=false",
		"-c", "init.defaultBranch=main",
		"-C", dir,
	}, args...)
	command := exec.Command("git", full...)
	command.Env = append(os.Environ(),
		"GIT_CONFIG_NOSYSTEM=1",
		"GIT_CONFIG_GLOBAL="+filepath.Join(os.TempDir(), "pi-studio-git-test-config"),
	)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, output)
	}
}
