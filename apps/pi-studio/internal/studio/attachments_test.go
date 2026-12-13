package studio

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testPromptImage(mime string, payload []byte) PromptImage {
	return PromptImage{
		Name: "shot.png",
		MIME: mime,
		Data: base64.StdEncoding.EncodeToString(payload),
	}
}

func TestWritePromptImagesStoresFilesInSession(t *testing.T) {
	sessionDir := t.TempDir()
	payload := []byte("not really a png")
	paths, err := writePromptImages(sessionDir, []PromptImage{testPromptImage("image/png", payload)})
	if err != nil {
		t.Fatalf("write images: %v", err)
	}
	if len(paths) != 1 {
		t.Fatalf("paths = %v", paths)
	}
	if filepath.Dir(paths[0]) != filepath.Join(sessionDir, "attachments") {
		t.Fatalf("stored outside the session attachments dir: %s", paths[0])
	}
	if !strings.HasPrefix(filepath.Base(paths[0]), "pasted-") || filepath.Ext(paths[0]) != ".png" {
		t.Fatalf("unexpected file name: %s", paths[0])
	}
	stored, err := os.ReadFile(paths[0])
	if err != nil {
		t.Fatalf("read stored image: %v", err)
	}
	if string(stored) != string(payload) {
		t.Fatalf("stored bytes = %q", stored)
	}
}

func TestWritePromptImagesKeepsOrder(t *testing.T) {
	sessionDir := t.TempDir()
	first := testPromptImage("image/png", []byte("first"))
	second := testPromptImage("image/jpeg", []byte("second"))
	paths, err := writePromptImages(sessionDir, []PromptImage{first, second})
	if err != nil {
		t.Fatalf("write images: %v", err)
	}
	if len(paths) != 2 {
		t.Fatalf("paths = %v", paths)
	}
	if filepath.Ext(paths[0]) != ".png" || filepath.Ext(paths[1]) != ".jpg" {
		t.Fatalf("extensions kept in order: %v", paths)
	}
	if paths[0] == paths[1] {
		t.Fatalf("two images share a path: %v", paths)
	}
}

func TestWritePromptImagesRefusesBadInput(t *testing.T) {
	sessionDir := t.TempDir()
	if _, err := writePromptImages(sessionDir, []PromptImage{testPromptImage("image/tiff", []byte("x"))}); err == nil {
		t.Fatal("accepts an unsupported MIME type")
	}
	if _, err := writePromptImages(sessionDir, []PromptImage{{MIME: "image/png", Data: "!!!not base64"}}); err == nil {
		t.Fatal("accepts invalid base64")
	}
	tooMany := make([]PromptImage, maxPromptImages+1)
	for index := range tooMany {
		tooMany[index] = testPromptImage("image/png", []byte("x"))
	}
	if _, err := writePromptImages(sessionDir, tooMany); err == nil {
		t.Fatal("accepts too many images")
	}
	if _, err := writePromptImages("", []PromptImage{testPromptImage("image/png", []byte("x"))}); err == nil {
		t.Fatal("accepts an empty session directory")
	}
}

func TestWritePromptImagesWritesNothingWithoutImages(t *testing.T) {
	sessionDir := t.TempDir()
	paths, err := writePromptImages(sessionDir, nil)
	if err != nil {
		t.Fatalf("write images: %v", err)
	}
	if len(paths) != 0 {
		t.Fatalf("paths = %v", paths)
	}
	if _, err := os.Stat(filepath.Join(sessionDir, "attachments")); !os.IsNotExist(err) {
		t.Fatalf("creates the attachments dir without images: %v", err)
	}
}

func TestPromptImagesAttachedKeepsMessage(t *testing.T) {
	if got := promptImagesAttached("看一下", nil); got != "看一下" {
		t.Fatalf("message without images = %q", got)
	}
	got := promptImagesAttached("看一下", []string{"C:\\tmp\\a.png"})
	if !strings.HasPrefix(got, "看一下\n\n") {
		t.Fatalf("message = %q", got)
	}
	if !strings.Contains(got, "- C:\\tmp\\a.png") {
		t.Fatalf("message misses the path: %q", got)
	}
	if only := promptImagesAttached("", []string{"C:\\tmp\\a.png"}); strings.HasPrefix(only, "\n") {
		t.Fatalf("image-only message starts with a blank line: %q", only)
	}
}

func TestPromptImagePayloadUsesContentBlocks(t *testing.T) {
	payload := promptImagePayload([]PromptImage{testPromptImage("IMAGE/PNG", []byte("x"))})
	if len(payload) != 1 {
		t.Fatalf("payload = %v", payload)
	}
	if payload[0]["type"] != "image" || payload[0]["mimeType"] != "image/png" {
		t.Fatalf("payload = %v", payload[0])
	}
	if promptImagePayload(nil) != nil {
		t.Fatal("builds a payload without images")
	}
}

// onePixelPNG is the smallest valid picture the prompt path can store.
var onePixelPNG = []byte{
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
	0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
	0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
	0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
	0x42, 0x60, 0x82,
}

func TestSendPromptWithImagesStoresTheFileAndPaths(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "图片 项目")
	info := createTestSession(t, service, projectPath)

	image := testPromptImage("image/png", onePixelPNG)
	if err := service.SendPromptWithImages(info.ID, "看一下这张图", []PromptImage{image}); err != nil {
		t.Fatalf("send prompt with image: %v", err)
	}
	waitFor(t, 30*time.Second, func() bool { return promptDone(service, info.ID) })

	service.mu.Lock()
	sessionDir := service.sessions[info.ID].sessionDir
	service.mu.Unlock()
	stored, err := os.ReadDir(filepath.Join(sessionDir, "attachments"))
	if err != nil {
		t.Fatalf("read attachments: %v", err)
	}
	if len(stored) != 1 {
		t.Fatalf("stored files = %d", len(stored))
	}
	path := filepath.Join(sessionDir, "attachments", stored[0].Name())
	bytes, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read stored image: %v", err)
	}
	if string(bytes) != string(onePixelPNG) {
		t.Fatal("stored bytes differ from the pasted bytes")
	}

	var promptEvent *SessionEvent
	for _, event := range service.SessionEvents(info.ID) {
		if event.Kind == "user" && event.Name == "prompt" {
			item := event
			promptEvent = &item
			break
		}
	}
	if promptEvent == nil {
		t.Fatal("the user prompt event is missing")
	}
	data, ok := promptEvent.Data.(map[string]any)
	if !ok {
		t.Fatalf("event data = %#v", promptEvent.Data)
	}
	text, _ := data["text"].(string)
	if !strings.Contains(text, "看一下这张图") || !strings.Contains(text, path) {
		t.Fatalf("event text = %q", text)
	}
	images, _ := data["images"].([]string)
	if len(images) != 1 || images[0] != path {
		t.Fatalf("event images = %#v", data["images"])
	}
}
