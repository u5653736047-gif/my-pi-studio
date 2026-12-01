package studio

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAuthLoginFlow(t *testing.T) {
	service, tempDir := newTestService(t)
	defer service.ShutdownAll()

	providers, err := service.ListAuthProviders()
	if err != nil {
		t.Fatal(err)
	}
	if len(providers) == 0 {
		t.Fatal("provider list is empty")
	}
	var anthropic *AuthProviderInfo
	for i, provider := range providers {
		if provider.ID == "anthropic" {
			anthropic = &providers[i]
		}
	}
	if anthropic == nil {
		t.Fatal("anthropic provider is missing")
	}
	if anthropic.CredentialType != "" {
		t.Fatalf("anthropic should start unconfigured: %s", anthropic.CredentialType)
	}

	prompts := make(chan AuthPromptRequest, 4)
	results := make(chan AuthLoginResult, 4)
	service.OnAuthPrompt = func(request AuthPromptRequest) { prompts <- request }
	service.OnAuthLoginResult = func(result AuthLoginResult) { results <- result }

	if _, err := service.StartAuthLogin("anthropic", "login-test-1"); err != nil {
		t.Fatal(err)
	}

	var prompt AuthPromptRequest
	select {
	case prompt = <-prompts:
	case <-time.After(10 * time.Second):
		t.Fatal("no auth prompt arrived")
	}
	if prompt.Type != "secret" {
		t.Fatalf("prompt type: %s", prompt.Type)
	}
	if prompt.Message == "" {
		t.Fatal("prompt message is empty")
	}
	if err := service.AnswerAuthPrompt(prompt.PromptID, "sk-ant-test-key"); err != nil {
		t.Fatal(err)
	}

	var result AuthLoginResult
	select {
	case result = <-results:
	case <-time.After(10 * time.Second):
		t.Fatal("no login result arrived")
	}
	if !result.Success {
		t.Fatalf("login failed: %s", result.Error)
	}

	authFile := filepath.Join(tempDir, "user-data", "auth.json")
	data, err := os.ReadFile(authFile)
	if err != nil {
		t.Fatal(err)
	}
	var stored map[string]map[string]any
	if err := json.Unmarshal(data, &stored); err != nil {
		t.Fatal(err)
	}
	if stored["anthropic"]["key"] != "sk-ant-test-key" {
		t.Fatalf("stored credential: %v", stored["anthropic"])
	}

	providers, err = service.ListAuthProviders()
	if err != nil {
		t.Fatal(err)
	}
	configured := false
	for _, provider := range providers {
		if provider.ID == "anthropic" && provider.CredentialType == "api_key" {
			configured = true
		}
	}
	if !configured {
		t.Fatal("anthropic should be configured after login")
	}

	if err := service.RemoveAuthCredential("anthropic"); err != nil {
		t.Fatal(err)
	}
	providers, err = service.ListAuthProviders()
	if err != nil {
		t.Fatal(err)
	}
	for _, provider := range providers {
		if provider.ID == "anthropic" && provider.CredentialType != "" {
			t.Fatal("anthropic should be unconfigured after removal")
		}
	}
}

func TestAuthCancelLogin(t *testing.T) {
	service, _ := newTestService(t)
	defer service.ShutdownAll()

	prompts := make(chan AuthPromptRequest, 4)
	results := make(chan AuthLoginResult, 4)
	service.OnAuthPrompt = func(request AuthPromptRequest) { prompts <- request }
	service.OnAuthLoginResult = func(result AuthLoginResult) { results <- result }

	if _, err := service.StartAuthLogin("openai", "login-test-cancel"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-prompts:
	case <-time.After(10 * time.Second):
		t.Fatal("no auth prompt arrived")
	}
	if err := service.CancelAuthLogin("login-test-cancel"); err != nil {
		t.Fatal(err)
	}
	select {
	case result := <-results:
		if result.Success {
			t.Fatal("cancelled login should not succeed")
		}
		if !result.Cancelled {
			t.Fatal("cancelled flag should be set")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no login result arrived")
	}
}

func TestAuthLoginUnknownProvider(t *testing.T) {
	service, _ := newTestService(t)
	defer service.ShutdownAll()

	if _, err := service.StartAuthLogin("no-such-provider", "login-test-x"); err == nil {
		t.Fatal("expected unknown provider error")
	}
}
