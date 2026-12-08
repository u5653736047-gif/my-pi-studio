package main

import (
	"log"
	"os"
	"path/filepath"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/updater"

	"pi-studio/internal/studio"
)

var SessionChanged = mygo.NewEvent[studio.SessionInfo]("session:changed")
var SessionOutput = mygo.NewEvent[studio.SessionEvent]("session:event")
var AuthPrompt = mygo.NewEvent[studio.AuthPromptRequest]("auth:prompt")
var AuthLoginResult = mygo.NewEvent[studio.AuthLoginResult]("auth:loginResult")
var UpdateChanged = mygo.NewEvent[studio.UpdateStatus]("update:changed")

func main() {
	userData, err := studio.DefaultUserDataDir()
	if err != nil {
		log.Fatalf("resolve user data directory: %v", err)
	}
	mygo.App.SetPath(mygo.PathUserData, userData)
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(userData, "logs"))
	mygo.Use(updater.Plugin)
	if os.Getenv("MYGO_GENERATE") == "" {
		_ = os.MkdirAll(userData, 0o700)
	}
	legacyRoots := []string{}
	if appData, err := mygo.App.Path(mygo.PathAppData); err == nil && appData != "" {
		legacyRoots = append(legacyRoots,
			filepath.Join(appData, "pi-studio"),
			filepath.Join(appData, "Pi Studio"),
		)
	}
	service := studio.NewServiceWithLegacyUserDataRoots(legacyRoots)
	if settings, err := service.GetStudioSettings(); err == nil {
		mygo.Updater.SetPrereleases(settings.Updates.Prereleases)
	}
	service.WarmRuntime()
	service.OnSessionInfo = func(info studio.SessionInfo) {
		if err := SessionChanged.Broadcast(info); err != nil {
			log.Printf("send session state: %v", err)
		}
	}
	service.OnSessionEvent = func(event studio.SessionEvent) {
		if err := SessionOutput.Broadcast(event); err != nil {
			log.Printf("send session event: %v", err)
		}
	}
	service.OnAuthPrompt = func(request studio.AuthPromptRequest) {
		if err := AuthPrompt.Broadcast(request); err != nil {
			log.Printf("send auth prompt: %v", err)
		}
	}
	service.OnAuthLoginResult = func(result studio.AuthLoginResult) {
		if err := AuthLoginResult.Broadcast(result); err != nil {
			log.Printf("send auth login result: %v", err)
		}
	}
	notifyUpdateChanged := func(status studio.UpdateStatus) {
		if err := UpdateChanged.Broadcast(status); err != nil {
			log.Printf("send update state: %v", err)
		}
	}
	service.OnUpdateChanged = notifyUpdateChanged
	updater.OnChange(func() { notifyUpdateChanged(service.GetUpdateStatus()) })

	mygo.BindAs("Studio", service)
	mygo.App.OnBeforeQuit(func(e *mygo.QuitEvent) {
		service.ShutdownAll()
	})
	mygo.App.WhenReady(func() {
		mygo.NewWindow(mygo.WindowOptions{
			Title:           "Pi Studio",
			Width:           1280,
			Height:          800,
			MinWidth:        860,
			MinHeight:       560,
			BackgroundColor: "light-dark(#f8f8f8, #181818)",
			StateKey:        "main",
			URL:             "/",
			TitleBarStyle:   mygo.TitleBarHidden,
			TitleBarHeight:  40,
		})
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
