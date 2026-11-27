package main

import (
	"log"

	"github.com/egoist/mygo"

	"pi-studio/internal/studio"
)

var SessionChanged = mygo.NewEvent[studio.SessionInfo]("session:changed")
var SessionOutput = mygo.NewEvent[studio.SessionEvent]("session:event")

func main() {
	service := studio.NewService()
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
