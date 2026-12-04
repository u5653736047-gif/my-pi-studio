package main

import (
	"log"

	"github.com/egoist/mygo"

	"pi-studio/internal/studio"
)

var SessionChanged = mygo.NewEvent[studio.SessionInfo]("session:changed")
var SessionOutput = mygo.NewEvent[studio.SessionEvent]("session:event")
var AuthPrompt = mygo.NewEvent[studio.AuthPromptRequest]("auth:prompt")
var AuthLoginResult = mygo.NewEvent[studio.AuthLoginResult]("auth:loginResult")

func main() {
	service := studio.NewService()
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
			BackgroundColor: "light-dark(#f6f7f9, #0f1115)",
			StateKey:        "main",
			URL:             "/",
		})
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
