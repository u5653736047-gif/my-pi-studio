package studio

import (
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/updater"
)

// UpdateSettings are the update choices of the settings dialog. The updater
// plugin keeps automatic checks and downloads in updater.json; the beta
// channel belongs to Pi Studio's settings file.
type UpdateSettings struct {
	AutomaticChecks    bool `json:"automaticChecks"`
	AutomaticDownloads bool `json:"automaticDownloads"`
	Prereleases        bool `json:"prereleases"`
}

// UpdateStatus is what the settings dialog shows about updates.
type UpdateStatus struct {
	Enabled            bool   `json:"enabled"`
	CurrentVersion     string `json:"currentVersion"`
	AvailableVersion   string `json:"availableVersion,omitempty"`
	AutomaticChecks    bool   `json:"automaticChecks"`
	AutomaticDownloads bool   `json:"automaticDownloads"`
	Prereleases        bool   `json:"prereleases"`
	LastCheck          string `json:"lastCheck,omitempty"`
}

// GetUpdateStatus returns the running version and the update preferences.
func (s *Service) GetUpdateStatus() UpdateStatus {
	settings, err := s.GetStudioSettings()
	if err != nil {
		settings = defaultStudioSettings()
	}
	status := UpdateStatus{
		Enabled:            mygo.Updater.Enabled(),
		CurrentVersion:     mygo.App.Version(),
		AvailableVersion:   updater.AvailableVersion(),
		AutomaticChecks:    updater.AutomaticChecks(),
		AutomaticDownloads: updater.AutomaticDownloads(),
		Prereleases:        settings.Updates.Prereleases,
	}
	if last := updater.LastCheck(); !last.IsZero() {
		status.LastCheck = last.UTC().Format(time.RFC3339)
	}
	return status
}

// SaveUpdateSettings stores the beta choice and applies every preference to
// the running updater.
func (s *Service) SaveUpdateSettings(input UpdateSettings) error {
	if err := s.saveUpdatePrereleases(input.Prereleases); err != nil {
		return err
	}
	mygo.Updater.SetPrereleases(input.Prereleases)
	updater.SetAutomaticChecks(input.AutomaticChecks)
	updater.SetAutomaticDownloads(input.AutomaticDownloads)
	if s.OnUpdateChanged != nil {
		s.OnUpdateChanged(s.GetUpdateStatus())
	}
	return nil
}

// CheckForUpdates opens the updater window and checks for a new version.
func (s *Service) CheckForUpdates() {
	updater.CheckForUpdates()
}

func (s *Service) saveUpdatePrereleases(on bool) error {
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
	if settings.Updates.Prereleases == on {
		return nil
	}
	settings.Updates.Prereleases = on
	return writeStudioSettingsFile(path, settings)
}
