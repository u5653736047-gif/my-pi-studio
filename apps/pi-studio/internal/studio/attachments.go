package studio

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	// maxPromptImages is how many images one message may carry.
	maxPromptImages = 6
	// maxPromptImageBytes is the decoded size limit of one image.
	maxPromptImageBytes = 10 * 1024 * 1024
	// maxPromptImagesTotalBytes is the decoded size limit of all images in one
	// message. It keeps the base64 JSONL line under the host scanner buffer.
	maxPromptImagesTotalBytes = 12 * 1024 * 1024
)

// PromptImage is one image the user pasted into the composer. Data is the
// base64 of the image bytes, without a data URL prefix.
type PromptImage struct {
	Name string `json:"name"`
	MIME string `json:"mime"`
	Data string `json:"data"`
}

// promptImageExtensions maps the MIME types the composer may send to the
// extension of the file it writes. Other types are refused.
var promptImageExtensions = map[string]string{
	"image/png":  "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif":  "gif",
	"image/bmp":  "bmp",
}

// attachmentDir is where one session keeps the files the user pasted.
func attachmentDir(sessionDir string) string {
	return filepath.Join(sessionDir, "attachments")
}

// writePromptImages writes the images of one message into the session
// directory and returns their absolute paths, in the order the user pasted
// them. A message with no images writes nothing.
func writePromptImages(sessionDir string, images []PromptImage) ([]string, error) {
	if len(images) == 0 {
		return nil, nil
	}
	if len(images) > maxPromptImages {
		return nil, fmt.Errorf("一条消息最多 %d 张图片", maxPromptImages)
	}
	dir := attachmentDir(sessionDir)
	if dir == sessionDir || sessionDir == "" {
		return nil, errors.New("会话目录无效")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}

	paths := make([]string, 0, len(images))
	total := 0
	for _, image := range images {
		extension, ok := promptImageExtensions[strings.ToLower(strings.TrimSpace(image.MIME))]
		if !ok {
			return nil, fmt.Errorf("不支持的图片类型：%s", image.MIME)
		}
		data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(image.Data))
		if err != nil || len(data) == 0 {
			return nil, errors.New("图片数据无效")
		}
		if len(data) > maxPromptImageBytes {
			return nil, fmt.Errorf("单张图片不能超过 %d MB", maxPromptImageBytes/1024/1024)
		}
		total += len(data)
		if total > maxPromptImagesTotalBytes {
			return nil, fmt.Errorf("一条消息的图片总量不能超过 %d MB", maxPromptImagesTotalBytes/1024/1024)
		}
		path := filepath.Join(dir, promptImageFileName(extension))
		if err := os.WriteFile(path, data, 0o600); err != nil {
			return nil, err
		}
		paths = append(paths, path)
	}
	return paths, nil
}

// promptImageFileName names one stored image so that two paste operations in
// the same millisecond never collide.
func promptImageFileName(extension string) string {
	buffer := make([]byte, 6)
	if _, err := rand.Read(buffer); err != nil {
		return fmt.Sprintf("pasted-%d.%s", time.Now().UnixNano(), extension)
	}
	return fmt.Sprintf("pasted-%d-%s.%s", time.Now().UnixMilli(), hex.EncodeToString(buffer), extension)
}

// promptImageText is the line the model reads so it can open an image again at
// full size with the read tool.
func promptImageText(paths []string) string {
	if len(paths) == 0 {
		return ""
	}
	lines := []string{"用户粘贴了以下图片。需要重新查看原图时，先读取这些路径。", ""}
	for _, path := range paths {
		lines = append(lines, "- "+path)
	}
	return strings.Join(lines, "\n")
}

// promptImagesAttached builds the text the model receives with its images.
func promptImagesAttached(message string, paths []string) string {
	text := promptImageText(paths)
	if text == "" {
		return message
	}
	if message == "" {
		return text
	}
	return message + "\n\n" + text
}

// promptImagePayload turns the stored images into the content blocks the SDK
// prompt takes.
func promptImagePayload(images []PromptImage) []map[string]string {
	if len(images) == 0 {
		return nil
	}
	payload := make([]map[string]string, 0, len(images))
	for _, image := range images {
		payload = append(payload, map[string]string{
			"type":     "image",
			"data":     strings.TrimSpace(image.Data),
			"mimeType": strings.ToLower(strings.TrimSpace(image.MIME)),
		})
	}
	return payload
}
