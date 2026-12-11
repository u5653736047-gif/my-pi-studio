package studio

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReadExternalFileReadsText(t *testing.T) {
	service := &Service{}
	dir := t.TempDir()
	path := filepath.Join(dir, "notes.md")
	if err := os.WriteFile(path, []byte("# title\n\ntext"), 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}

	content, err := service.ReadExternalFile(path)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if content.Text != "# title\n\ntext" {
		t.Fatalf("text = %q", content.Text)
	}
	if content.Path != path {
		t.Fatalf("path = %q, want %q", content.Path, path)
	}
	if content.Size != int64(len("# title\n\ntext")) {
		t.Fatalf("size = %d", content.Size)
	}
	if content.Binary || content.Truncated {
		t.Fatalf("binary = %v, truncated = %v", content.Binary, content.Truncated)
	}
}

func TestReadExternalFileRejectsRelativePath(t *testing.T) {
	service := &Service{}
	if _, err := service.ReadExternalFile("notes.md"); err == nil {
		t.Fatal("reads a relative path")
	}
	if _, err := service.ReadExternalFile("  "); err == nil {
		t.Fatal("reads an empty path")
	}
}

func TestReadExternalFileRejectsMissingFile(t *testing.T) {
	service := &Service{}
	missing := filepath.Join(t.TempDir(), "missing.txt")
	if _, err := service.ReadExternalFile(missing); err == nil {
		t.Fatal("reads a missing file")
	}
}

func TestReadExternalFileRejectsDirectory(t *testing.T) {
	service := &Service{}
	if _, err := service.ReadExternalFile(t.TempDir()); err == nil {
		t.Fatal("reads a directory")
	}
}

func TestReadExternalFileMarksBinary(t *testing.T) {
	service := &Service{}
	path := filepath.Join(t.TempDir(), "image.bin")
	if err := os.WriteFile(path, []byte{'a', 0, 'b'}, 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}

	content, err := service.ReadExternalFile(path)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if !content.Binary {
		t.Fatal("a file with a null byte is not binary")
	}
	if content.Text != "" {
		t.Fatalf("text = %q, want empty", content.Text)
	}
}

func TestReadExternalFileTruncatesLargeFile(t *testing.T) {
	service := &Service{}
	path := filepath.Join(t.TempDir(), "large.txt")
	body := strings.Repeat("a", workspaceMaxFileBytes+64)
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}

	content, err := service.ReadExternalFile(path)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if !content.Truncated {
		t.Fatal("a file over the size limit is not truncated")
	}
	if len(content.Text) != workspaceMaxFileBytes {
		t.Fatalf("text length = %d, want %d", len(content.Text), workspaceMaxFileBytes)
	}
}

func TestWriteWorkspaceFileWritesText(t *testing.T) {
	service := &Service{}
	dir := t.TempDir()
	path := filepath.Join(dir, "notes.md")
	if err := os.WriteFile(path, []byte("old\n"), 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}

	content, err := service.ReadWorkspaceFile(dir, "notes.md")
	if err != nil {
		t.Fatalf("read file: %v", err)
	}

	result, err := service.WriteWorkspaceFile(dir, "notes.md", "new\r\ntext\r\n", content.Size, content.ModTime)
	if err != nil {
		t.Fatalf("write file: %v", err)
	}
	if result.Conflict {
		t.Fatal("an unchanged file reports a conflict")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read written file: %v", err)
	}
	if string(data) != "new\r\ntext\r\n" {
		t.Fatalf("file = %q, want the written bytes with their line endings", data)
	}
	if result.Size != int64(len("new\r\ntext\r\n")) {
		t.Fatalf("size = %d", result.Size)
	}

	again, err := service.ReadWorkspaceFile(dir, "notes.md")
	if err != nil {
		t.Fatalf("read file again: %v", err)
	}
	if again.Text != "new\r\ntext\r\n" {
		t.Fatalf("text = %q", again.Text)
	}
}

func TestWriteWorkspaceFileReportsConflict(t *testing.T) {
	service := &Service{}
	dir := t.TempDir()
	path := filepath.Join(dir, "notes.md")
	if err := os.WriteFile(path, []byte("old\n"), 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}

	content, err := service.ReadWorkspaceFile(dir, "notes.md")
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if err := os.WriteFile(path, []byte("changed by pi\n"), 0o644); err != nil {
		t.Fatalf("change file: %v", err)
	}

	result, err := service.WriteWorkspaceFile(dir, "notes.md", "mine\n", content.Size, content.ModTime)
	if err != nil {
		t.Fatalf("write file: %v", err)
	}
	if !result.Conflict {
		t.Fatal("a file changed on disk does not report a conflict")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if string(data) != "changed by pi\n" {
		t.Fatalf("file = %q, want the bytes on disk", data)
	}
}

func TestWriteWorkspaceFileRejectsPathOutsideProject(t *testing.T) {
	service := &Service{}
	dir := t.TempDir()
	outside := filepath.Join(t.TempDir(), "escape.txt")
	if err := os.WriteFile(outside, []byte("old\n"), 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}

	if _, err := service.WriteWorkspaceFile(dir, "../escape.txt", "mine\n", 4, 0); err == nil {
		t.Fatal("writes a path outside the project")
	}
	data, err := os.ReadFile(outside)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if string(data) != "old\n" {
		t.Fatalf("file = %q, want the original bytes", data)
	}
}

func TestWriteWorkspaceFileRejectsMissingFile(t *testing.T) {
	service := &Service{}
	dir := t.TempDir()
	if _, err := service.WriteWorkspaceFile(dir, "missing.txt", "mine\n", 0, 0); err == nil {
		t.Fatal("creates a file that does not exist")
	}
}

func TestWriteWorkspaceFileRejectsOversizedText(t *testing.T) {
	service := &Service{}
	dir := t.TempDir()
	path := filepath.Join(dir, "notes.md")
	if err := os.WriteFile(path, []byte("old\n"), 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}

	text := strings.Repeat("a", workspaceMaxFileBytes+1)
	if _, err := service.WriteWorkspaceFile(dir, "notes.md", text, 4, 0); err == nil {
		t.Fatal("writes text beyond the size limit")
	}
}
