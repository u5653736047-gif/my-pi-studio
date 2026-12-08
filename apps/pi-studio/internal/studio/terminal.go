package studio

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/egoist/mygo"
)

const (
	TerminalToolNone       = "none"
	TerminalToolBash       = "bash"
	TerminalToolPowerShell = "powershell"
)

func defaultTerminalSettings() TerminalSettings {
	return TerminalSettings{DefaultTool: TerminalToolNone}
}

func validTerminalTool(tool string) bool {
	switch tool {
	case TerminalToolNone, TerminalToolBash, TerminalToolPowerShell:
		return true
	default:
		return false
	}
}

func cleanTerminalExecutablePath(path string) (string, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return "", errors.New("终端程序路径不能为空")
	}
	if !filepath.IsAbs(path) {
		return "", fmt.Errorf("终端程序路径必须是绝对路径: %s", path)
	}
	clean := filepath.Clean(path)
	info, err := os.Stat(clean)
	if err != nil {
		return "", fmt.Errorf("终端程序不存在: %s", clean)
	}
	if info.IsDir() {
		return "", fmt.Errorf("终端程序路径不是文件: %s", clean)
	}
	return clean, nil
}

func validateTerminalSettingsShape(input TerminalSettings) (TerminalSettings, error) {
	tool := strings.TrimSpace(input.DefaultTool)
	if !validTerminalTool(tool) {
		return TerminalSettings{}, fmt.Errorf("不支持的默认终端: %s", input.DefaultTool)
	}
	settings := TerminalSettings{DefaultTool: tool}
	if path := strings.TrimSpace(input.BashPath); path != "" {
		if !filepath.IsAbs(path) {
			return TerminalSettings{}, fmt.Errorf("终端程序路径必须是绝对路径: %s", path)
		}
		settings.BashPath = filepath.Clean(path)
	}
	if path := strings.TrimSpace(input.PowerShellPath); path != "" {
		if !filepath.IsAbs(path) {
			return TerminalSettings{}, fmt.Errorf("终端程序路径必须是绝对路径: %s", path)
		}
		settings.PowerShellPath = filepath.Clean(path)
	}
	return settings, nil
}

func validateTerminalSettings(input TerminalSettings) (TerminalSettings, error) {
	settings, err := validateTerminalSettingsShape(input)
	if err != nil {
		return TerminalSettings{}, err
	}
	for _, path := range []string{settings.BashPath, settings.PowerShellPath} {
		if path == "" {
			continue
		}
		if _, err := cleanTerminalExecutablePath(path); err != nil {
			return TerminalSettings{}, err
		}
	}
	return settings, nil
}

func normalizeTerminalExecutablePath(path string) string {
	path = strings.TrimSpace(path)
	if path == "" || !filepath.IsAbs(path) {
		return ""
	}
	clean := filepath.Clean(path)
	if info, err := os.Stat(clean); err == nil && info.IsDir() {
		return ""
	}
	return clean
}

func normalizeTerminalSettings(settings TerminalSettings) TerminalSettings {
	tool := strings.TrimSpace(settings.DefaultTool)
	if !validTerminalTool(tool) {
		tool = TerminalToolNone
	}
	return TerminalSettings{
		DefaultTool:    tool,
		BashPath:       normalizeTerminalExecutablePath(settings.BashPath),
		PowerShellPath: normalizeTerminalExecutablePath(settings.PowerShellPath),
	}
}

func (s *Service) currentTerminalSettings() TerminalSettings {
	settings, err := s.GetStudioSettings()
	if err != nil {
		log.Printf("read terminal settings: %v", err)
		return defaultTerminalSettings()
	}
	return settings.Terminal
}

func (s *Service) PickTerminalExecutable(ctx context.Context) (string, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: mygo.CallerWindow(ctx),
		Title:  "选择终端程序",
		Filters: []mygo.FileFilter{
			{Name: "终端程序", Extensions: []string{"exe"}},
		},
	})
	if err != nil {
		return "", err
	}
	if len(paths) == 0 {
		return "", nil
	}
	return cleanTerminalExecutablePath(paths[0])
}

func sendTerminalSettings(host *hostProcess, settings TerminalSettings) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":   fmt.Sprintf("terminal-config-%d", time.Now().UnixNano()),
		"type": "terminal_config",
		"settings": map[string]any{
			"defaultTool":    settings.DefaultTool,
			"bashPath":       settings.BashPath,
			"powerShellPath": settings.PowerShellPath,
		},
	})
	cancel()
	if err != nil {
		return err
	}
	if response.Success == nil || !*response.Success {
		return errors.New(response.Error)
	}
	return nil
}
