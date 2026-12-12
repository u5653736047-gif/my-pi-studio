package studio

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	storedAgentPresetsVersion = 1
	agentPresetsFilename      = "agent-presets.json"
	maxPresetNameRunes        = 80
)

var supportedAgentTools = []string{
	"read",
	"bash",
	"powershell",
	"edit",
	"write",
	"grep",
	"find",
	"ls",
	"codemode",
	"tool_search",
}

var supportedAgentToolSet = func() map[string]struct{} {
	set := make(map[string]struct{}, len(supportedAgentTools))
	for _, name := range supportedAgentTools {
		set[name] = struct{}{}
	}
	return set
}()

type storedAgentPresets struct {
	Version int           `json:"version"`
	Presets []AgentPreset `json:"presets"`
}

// defaultAgentTools 是 Pi 自带的默认工具集。
var defaultAgentTools = []string{"read", "bash", "edit", "write"}

func defaultSessionTools() []string {
	return cloneStrings(defaultAgentTools)
}

func normalizeAgentTools(tools []string) ([]string, error) {
	selected := make(map[string]struct{}, len(tools))
	for _, raw := range tools {
		name := strings.TrimSpace(raw)
		if _, ok := supportedAgentToolSet[name]; !ok {
			return nil, fmt.Errorf("不支持的工具: %s", raw)
		}
		selected[name] = struct{}{}
	}
	if len(selected) == 0 {
		return nil, errors.New("至少选择一个工具")
	}
	result := make([]string, 0, len(selected))
	for _, name := range supportedAgentTools {
		if _, ok := selected[name]; ok {
			result = append(result, name)
		}
	}
	return result, nil
}

func normalizeSessionTools(tools []string, defaultTool string) ([]string, error) {
	if len(tools) == 0 {
		return defaultSessionToolsFor(defaultTool), nil
	}
	return normalizeAgentTools(tools)
}

func defaultSessionToolsFor(defaultTool string) []string {
	tools := defaultSessionTools()
	if defaultTool != TerminalToolPowerShell {
		return tools
	}
	for i, name := range tools {
		if name == TerminalToolBash {
			tools[i] = TerminalToolPowerShell
		}
	}
	return tools
}

func normalizePresetName(raw string) (string, error) {
	name := normalizeSessionName(raw)
	if name == "" {
		return "", errors.New("预设名称不能为空")
	}
	if len([]rune(name)) > maxPresetNameRunes {
		return "", fmt.Errorf("预设名称不能超过 %d 个字符", maxPresetNameRunes)
	}
	return name, nil
}

func cloneStrings(items []string) []string {
	if len(items) == 0 {
		return nil
	}
	copied := make([]string, len(items))
	copy(copied, items)
	return copied
}

func cloneSessionInfo(info SessionInfo) SessionInfo {
	info.Tools = cloneStrings(info.Tools)
	return info
}

func cloneAgentPreset(preset AgentPreset) AgentPreset {
	preset.Tools = cloneStrings(preset.Tools)
	if preset.Tools == nil {
		preset.Tools = []string{}
	}
	return preset
}

func cloneAgentPresets(presets []AgentPreset) []AgentPreset {
	result := make([]AgentPreset, len(presets))
	for i, preset := range presets {
		result[i] = cloneAgentPreset(preset)
	}
	return result
}

func (s *Service) ListAgentPresets() ([]AgentPreset, error) {
	s.presetsMu.Lock()
	defer s.presetsMu.Unlock()
	presets, err := s.readAgentPresetsLocked()
	if err != nil {
		return nil, err
	}
	return cloneAgentPresets(presets), nil
}

func (s *Service) CreateAgentPreset(input AgentPresetInput) (AgentPreset, error) {
	name, err := normalizePresetName(input.Name)
	if err != nil {
		return AgentPreset{}, err
	}
	tools, err := normalizeAgentTools(input.Tools)
	if err != nil {
		return AgentPreset{}, err
	}

	s.presetsMu.Lock()
	defer s.presetsMu.Unlock()
	presets, err := s.readAgentPresetsLocked()
	if err != nil {
		return AgentPreset{}, err
	}
	for _, existing := range presets {
		if strings.EqualFold(existing.Name, name) {
			return AgentPreset{}, errors.New("已存在同名预设")
		}
	}

	now := time.Now().Format(time.RFC3339)
	preset := AgentPreset{
		ID:        newPresetID(presets),
		Name:      name,
		Tools:     tools,
		CreatedAt: now,
		UpdatedAt: now,
	}
	presets = append(presets, preset)
	if err := s.writeAgentPresetsLocked(presets); err != nil {
		return AgentPreset{}, err
	}
	return cloneAgentPreset(preset), nil
}

func (s *Service) UpdateAgentPreset(id string, input AgentPresetInput) (AgentPreset, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return AgentPreset{}, errors.New("预设标识不能为空")
	}
	name, err := normalizePresetName(input.Name)
	if err != nil {
		return AgentPreset{}, err
	}
	tools, err := normalizeAgentTools(input.Tools)
	if err != nil {
		return AgentPreset{}, err
	}

	s.presetsMu.Lock()
	defer s.presetsMu.Unlock()
	presets, err := s.readAgentPresetsLocked()
	if err != nil {
		return AgentPreset{}, err
	}

	index := -1
	for i, existing := range presets {
		if existing.ID == id {
			index = i
			continue
		}
		if strings.EqualFold(existing.Name, name) {
			return AgentPreset{}, errors.New("已存在同名预设")
		}
	}
	if index < 0 {
		return AgentPreset{}, errors.New("预设不存在")
	}

	presets[index].Name = name
	presets[index].Tools = tools
	presets[index].UpdatedAt = time.Now().Format(time.RFC3339)
	if err := s.writeAgentPresetsLocked(presets); err != nil {
		return AgentPreset{}, err
	}
	return cloneAgentPreset(presets[index]), nil
}

func (s *Service) DeleteAgentPreset(id string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("预设标识不能为空")
	}

	s.presetsMu.Lock()
	defer s.presetsMu.Unlock()
	presets, err := s.readAgentPresetsLocked()
	if err != nil {
		return err
	}

	index := -1
	for i, existing := range presets {
		if existing.ID == id {
			index = i
			break
		}
	}
	if index < 0 {
		return errors.New("预设不存在")
	}

	presets = append(presets[:index], presets[index+1:]...)
	return s.writeAgentPresetsLocked(presets)
}

func (s *Service) readAgentPresetsLocked() ([]AgentPreset, error) {
	userData, err := s.userDataDir()
	if err != nil {
		return nil, err
	}
	primaryPath := filepath.Join(userData, agentPresetsFilename)
	data, err := os.ReadFile(primaryPath)
	if errors.Is(err, os.ErrNotExist) {
		return []AgentPreset{}, nil
	}
	if err != nil {
		return nil, err
	}

	var stored storedAgentPresets
	if err := json.Unmarshal(data, &stored); err != nil {
		return nil, err
	}
	result := make([]AgentPreset, 0, len(stored.Presets))
	for _, preset := range stored.Presets {
		name, err := normalizePresetName(preset.Name)
		if err != nil {
			continue
		}
		tools, err := normalizeAgentTools(preset.Tools)
		if err != nil {
			continue
		}
		id := strings.TrimSpace(preset.ID)
		if id == "" {
			continue
		}
		preset.ID = id
		preset.Name = name
		preset.Tools = tools
		result = append(result, preset)
	}
	return result, nil
}

func (s *Service) writeAgentPresetsLocked(presets []AgentPreset) error {
	userData, err := s.userDataDir()
	if err != nil {
		return err
	}
	path := filepath.Join(userData, agentPresetsFilename)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(storedAgentPresets{
		Version: storedAgentPresetsVersion,
		Presets: presets,
	}, "", "  ")
	if err != nil {
		return err
	}
	temporary := path + ".tmp"
	if err := os.WriteFile(temporary, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(temporary, path); err != nil {
		_ = os.Remove(temporary)
		return err
	}
	return nil
}

func newPresetID(existing []AgentPreset) string {
	used := make(map[string]struct{}, len(existing))
	for _, item := range existing {
		used[item.ID] = struct{}{}
	}
	for {
		buf := make([]byte, 4)
		if _, err := rand.Read(buf); err != nil {
			return fmt.Sprintf("p-%d", time.Now().UnixNano())
		}
		id := "p-" + hex.EncodeToString(buf)
		if _, exists := used[id]; !exists {
			return id
		}
	}
}
