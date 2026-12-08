package studio

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const studioSettingsVersion = 1

func defaultStudioSettings() StudioSettings {
	return StudioSettings{
		Version: studioSettingsVersion,
		ToolDisplay: StudioToolDisplaySettings{
			SuccessExpansion: "collapsed",
			FailureExpansion: "collapsed",
		},
	}
}

func normalizeStudioSettings(input StudioSettings) StudioSettings {
	input.Theme = strings.TrimSpace(input.Theme)
	input.DefaultModel.ProviderID = strings.TrimSpace(input.DefaultModel.ProviderID)
	input.DefaultModel.ModelID = strings.TrimSpace(input.DefaultModel.ModelID)
	input.DefaultModel.ThinkingLevel = strings.TrimSpace(input.DefaultModel.ThinkingLevel)
	input.SelectedAgentPresetID = strings.TrimSpace(input.SelectedAgentPresetID)
	input.ToolDisplay.SuccessExpansion = strings.TrimSpace(input.ToolDisplay.SuccessExpansion)
	input.ToolDisplay.FailureExpansion = strings.TrimSpace(input.ToolDisplay.FailureExpansion)
	if input.ToolDisplay.SuccessExpansion == "" {
		input.ToolDisplay.SuccessExpansion = "collapsed"
	}
	if input.ToolDisplay.FailureExpansion == "" {
		input.ToolDisplay.FailureExpansion = "collapsed"
	}
	return input
}

func validateStudioSettings(settings StudioSettings) error {
	if settings.Version != studioSettingsVersion {
		return fmt.Errorf("设置版本必须是 %d", studioSettingsVersion)
	}
	if settings.Theme != "" && settings.Theme != "light" && settings.Theme != "dark" {
		return fmt.Errorf("未知主题 %q", settings.Theme)
	}
	if (settings.DefaultModel.ProviderID == "") != (settings.DefaultModel.ModelID == "") {
		return errors.New("默认模型服务和模型必须同时选择")
	}
	if settings.ToolDisplay.SuccessExpansion != "collapsed" && settings.ToolDisplay.SuccessExpansion != "expanded" {
		return fmt.Errorf("未知成功工具展开方式 %q", settings.ToolDisplay.SuccessExpansion)
	}
	if settings.ToolDisplay.FailureExpansion != "collapsed" && settings.ToolDisplay.FailureExpansion != "expanded" {
		return fmt.Errorf("未知失败工具展开方式 %q", settings.ToolDisplay.FailureExpansion)
	}
	return nil
}

func (s *Service) studioSettingsPath() (string, error) {
	userData, err := s.userDataDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(userData, "studio-settings.json"), nil
}

func readStudioSettingsFile(path string) (StudioSettings, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return defaultStudioSettings(), nil
	}
	if err != nil {
		return StudioSettings{}, err
	}
	var settings StudioSettings
	if err := json.Unmarshal(data, &settings); err != nil {
		return StudioSettings{}, err
	}
	settings = normalizeStudioSettings(settings)
	if err := validateStudioSettings(settings); err != nil {
		return StudioSettings{}, err
	}
	return settings, nil
}

func writeStudioSettingsFile(path string, settings StudioSettings) error {
	data, err := json.MarshalIndent(settings, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return writeFileAtomic(path, data, 0o600)
}

func (s *Service) HasStudioSettings() (bool, error) {
	path, err := s.studioSettingsPath()
	if err != nil {
		return false, err
	}
	return fileExists(path), nil
}

func (s *Service) GetStudioSettings() (StudioSettings, error) {
	s.studioSettingsMu.Lock()
	defer s.studioSettingsMu.Unlock()
	path, err := s.studioSettingsPath()
	if err != nil {
		return StudioSettings{}, err
	}
	return readStudioSettingsFile(path)
}

func (s *Service) SaveStudioSettings(settings StudioSettings) error {
	settings = normalizeStudioSettings(settings)
	if err := validateStudioSettings(settings); err != nil {
		return err
	}
	s.studioSettingsMu.Lock()
	defer s.studioSettingsMu.Unlock()
	path, err := s.studioSettingsPath()
	if err != nil {
		return err
	}
	return writeStudioSettingsFile(path, settings)
}

func (s *Service) updateStudioDefaultModel(selection ModelSelection) error {
	s.studioSettingsMu.Lock()
	defer s.studioSettingsMu.Unlock()
	path, err := s.studioSettingsPath()
	if err != nil {
		return err
	}
	settings, err := readStudioSettingsFile(path)
	if err != nil {
		return err
	}
	if settings.DefaultModel == selection {
		return nil
	}
	settings.DefaultModel = selection
	return writeStudioSettingsFile(path, settings)
}
