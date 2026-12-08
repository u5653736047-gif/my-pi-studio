package studio

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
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
		Terminal: defaultTerminalSettings(),
		Updates:  StudioUpdateSettings{},
	}
}

func trimStudioSettings(input StudioSettings) StudioSettings {
	input.Theme = strings.TrimSpace(input.Theme)
	input.DefaultModel.ProviderID = strings.TrimSpace(input.DefaultModel.ProviderID)
	input.DefaultModel.ModelID = strings.TrimSpace(input.DefaultModel.ModelID)
	input.DefaultModel.ThinkingLevel = strings.TrimSpace(input.DefaultModel.ThinkingLevel)
	input.SelectedAgentPresetID = strings.TrimSpace(input.SelectedAgentPresetID)
	input.ToolDisplay.SuccessExpansion = strings.TrimSpace(input.ToolDisplay.SuccessExpansion)
	input.ToolDisplay.FailureExpansion = strings.TrimSpace(input.ToolDisplay.FailureExpansion)
	input.Terminal.DefaultTool = strings.TrimSpace(input.Terminal.DefaultTool)
	input.Terminal.BashPath = strings.TrimSpace(input.Terminal.BashPath)
	input.Terminal.PowerShellPath = strings.TrimSpace(input.Terminal.PowerShellPath)
	return input
}

func normalizeStudioSettings(input StudioSettings) StudioSettings {
	input = trimStudioSettings(input)
	if input.ToolDisplay.SuccessExpansion == "" {
		input.ToolDisplay.SuccessExpansion = "collapsed"
	}
	if input.ToolDisplay.FailureExpansion == "" {
		input.ToolDisplay.FailureExpansion = "collapsed"
	}
	input.Terminal = normalizeTerminalSettings(input.Terminal)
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
	if _, err := validateTerminalSettingsShape(settings.Terminal); err != nil {
		return err
	}
	return nil
}

func cleanStudioSettingsForSave(input StudioSettings) (StudioSettings, error) {
	settings := trimStudioSettings(input)
	terminal, err := validateTerminalSettingsShape(settings.Terminal)
	if err != nil {
		return StudioSettings{}, err
	}
	settings.Terminal = terminal
	if settings.ToolDisplay.SuccessExpansion == "" {
		settings.ToolDisplay.SuccessExpansion = "collapsed"
	}
	if settings.ToolDisplay.FailureExpansion == "" {
		settings.ToolDisplay.FailureExpansion = "collapsed"
	}
	if err := validateStudioSettings(settings); err != nil {
		return StudioSettings{}, err
	}
	return settings, nil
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

func (s *Service) SaveStudioSettings(input StudioSettings) error {
	settings, err := cleanStudioSettingsForSave(input)
	if err != nil {
		return err
	}
	path, err := s.studioSettingsPath()
	if err != nil {
		return err
	}
	s.studioSettingsMu.Lock()
	previous, readErr := readStudioSettingsFile(path)
	terminalChanged := readErr != nil || previous.Terminal != settings.Terminal
	if terminalChanged {
		terminal, terminalErr := validateTerminalSettings(settings.Terminal)
		if terminalErr != nil {
			s.studioSettingsMu.Unlock()
			return terminalErr
		}
		settings.Terminal = terminal
	}
	err = writeStudioSettingsFile(path, settings)
	s.studioSettingsMu.Unlock()
	if err != nil {
		return err
	}
	if terminalChanged {
		if host := s.runtimeIfAlive(); host != nil {
			if err := sendTerminalSettings(host, settings.Terminal); err != nil {
				log.Printf("sync terminal settings to sdk host: %v", err)
			}
		}
	}
	return nil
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
