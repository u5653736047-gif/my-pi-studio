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

	modelProviders, err := service.ListConfiguredModelProviders()
	if err != nil {
		t.Fatal(err)
	}
	var anthropicModels *ModelProviderInfo
	for i, provider := range modelProviders {
		if provider.ID == "anthropic" {
			anthropicModels = &modelProviders[i]
		}
	}
	if anthropicModels == nil {
		t.Fatal("configured model providers should include anthropic")
	}
	if len(anthropicModels.Models) == 0 {
		t.Fatal("anthropic should expose models")
	}
	if len(anthropicModels.Models[0].ThinkingLevels) == 0 {
		t.Fatal("anthropic models should expose thinking levels")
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
	modelProviders, err = service.ListConfiguredModelProviders()
	if err != nil {
		t.Fatal(err)
	}
	for _, provider := range modelProviders {
		if provider.ID == "anthropic" {
			t.Fatal("configured model providers should not include anthropic after removal")
		}
	}
}

func TestSessionModelSelection(t *testing.T) {
	service, tempDir := newTestService(t)
	defer service.ShutdownAll()

	authFile := filepath.Join(tempDir, "user-data", "auth.json")
	if err := os.MkdirAll(filepath.Dir(authFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(authFile, []byte(`{"anthropic":{"type":"api_key","key":"sk-ant-test-key"}}`), 0o600); err != nil {
		t.Fatal(err)
	}

	providers, err := service.ListConfiguredModelProviders()
	if err != nil {
		t.Fatal(err)
	}
	var anthropic *ModelProviderInfo
	for i, provider := range providers {
		if provider.ID == "anthropic" {
			anthropic = &providers[i]
		}
	}
	if anthropic == nil || len(anthropic.Models) == 0 {
		t.Fatal("anthropic models are missing")
	}
	model := anthropic.Models[0]
	if len(model.ThinkingLevels) == 0 {
		t.Fatal("thinking levels are missing")
	}

	projectPath := makeProject(t, tempDir, "模型项目")
	initialLevel := model.ThinkingLevels[0]
	info, err := service.CreateSession(CreateSessionInput{
		ProjectPath:   projectPath,
		ProviderID:    anthropic.ID,
		ModelID:       model.ID,
		ThinkingLevel: initialLevel,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer service.CloseSession(info.ID)
	if info.ModelProviderID != anthropic.ID || info.ModelID != model.ID {
		t.Fatalf("created model: %s/%s", info.ModelProviderID, info.ModelID)
	}
	if info.ThinkingLevel != initialLevel {
		t.Fatalf("created thinking level: %s", info.ThinkingLevel)
	}

	nextLevel := model.ThinkingLevels[len(model.ThinkingLevels)-1]
	if err := service.SetSessionModel(info.ID, ModelSelection{
		ProviderID:    anthropic.ID,
		ModelID:       model.ID,
		ThinkingLevel: nextLevel,
	}); err != nil {
		t.Fatal(err)
	}
	var updated SessionInfo
	for _, item := range service.ListSessions() {
		if item.ID == info.ID {
			updated = item
		}
	}
	if updated.ID == "" {
		t.Fatal("session is missing")
	}
	if updated.ModelProviderID != anthropic.ID || updated.ModelID != model.ID {
		t.Fatalf("updated model: %s/%s", updated.ModelProviderID, updated.ModelID)
	}
	if updated.ThinkingLevel != nextLevel {
		t.Fatalf("updated thinking level: %s", updated.ThinkingLevel)
	}

	metadata, err := os.ReadFile(filepath.Join(tempDir, "user-data", "sessions", info.ID, "session.json"))
	if err != nil {
		t.Fatal(err)
	}
	var stored storedSession
	if err := json.Unmarshal(metadata, &stored); err != nil {
		t.Fatal(err)
	}
	if stored.Info.ModelProviderID != anthropic.ID || stored.Info.ModelID != model.ID || stored.Info.ThinkingLevel != nextLevel {
		t.Fatalf("stored model selection: %s/%s/%s", stored.Info.ModelProviderID, stored.Info.ModelID, stored.Info.ThinkingLevel)
	}

	host, err := service.startSessionHost(info.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := service.initializeSessionHost(info.ID, host); err != nil {
		host.kill()
		t.Fatal(err)
	}
	if err := host.shutdown(5 * time.Second); err != nil {
		host.kill()
		t.Fatal(err)
	}
	for _, item := range service.ListSessions() {
		if item.ID != info.ID {
			continue
		}
		if item.ModelProviderID != anthropic.ID || item.ModelID != model.ID {
			t.Fatalf("initialized model: %s/%s", item.ModelProviderID, item.ModelID)
		}
		if item.ThinkingLevel != nextLevel {
			t.Fatalf("initialized thinking level: %s", item.ThinkingLevel)
		}
		return
	}
	t.Fatal("initialized session is missing")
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
