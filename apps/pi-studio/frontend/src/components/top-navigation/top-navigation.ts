import "./top-navigation.css";

import { requiredElement } from "../../lib/dom";
import type { Session } from "../../models/session";
import { stateLabel } from "../../state/sessions";
import { createAgentPresetIcon, createIcon } from "../icon/icon";
import { createPiLogo } from "../pi-logo/pi-logo";

export type TopNavigationCallbacks = {
  onToggleSessions(): void;
};

export type TopNavigationState = {
  session: Session | undefined;
  presetName?: string;
};

export type TopNavigationView = {
  element: HTMLElement;
  render(state: TopNavigationState): void;
  setSessionsExpanded(expanded: boolean): void;
  focusSessions(): void;
};

export function createTopNavigation(callbacks: TopNavigationCallbacks): TopNavigationView {
  const element = document.createElement("nav");
  element.className = "top-navigation";
  element.setAttribute("aria-label", "顶部导航");
  element.innerHTML = `
    <div class="top-navigation-leading">
      <span class="top-navigation-brand" title="Pi Studio">
        <span class="top-navigation-brand-icon" aria-hidden="true"></span>
        <span class="top-navigation-brand-name">Pi Studio</span>
      </span>
      <button class="top-navigation-button" type="button" data-top-navigation-action="sessions" aria-label="折叠会话面板" aria-expanded="true" title="折叠会话面板 (Ctrl+B)"></button>
    </div>
    <div class="top-navigation-session">
      <strong class="top-navigation-title">选择一个会话</strong>
      <div class="top-navigation-meta">
        <span class="top-navigation-workspace">
          <span class="top-navigation-workspace-icon" aria-hidden="true" hidden></span>
          <span class="top-navigation-path">创建或选择一个会话开始工作。</span>
        </span>
        <span class="top-navigation-preset" hidden>
          <span class="top-navigation-preset-icon" aria-hidden="true"></span>
          <span class="top-navigation-preset-name"></span>
        </span>
        <span class="top-navigation-state" hidden></span>
      </div>
    </div>
  `;

  const brandIcon = requiredElement<HTMLElement>(element, ".top-navigation-brand-icon");
  const sessionsButton = requiredElement<HTMLButtonElement>(element, "[data-top-navigation-action='sessions']");
  const title = requiredElement<HTMLElement>(element, ".top-navigation-title");
  const workspace = requiredElement<HTMLElement>(element, ".top-navigation-workspace");
  const workspaceIcon = requiredElement<HTMLElement>(element, ".top-navigation-workspace-icon");
  const path = requiredElement<HTMLElement>(element, ".top-navigation-path");
  const preset = requiredElement<HTMLElement>(element, ".top-navigation-preset");
  const presetIcon = requiredElement<HTMLElement>(element, ".top-navigation-preset-icon");
  const presetName = requiredElement<HTMLElement>(element, ".top-navigation-preset-name");
  const stateBadge = requiredElement<HTMLElement>(element, ".top-navigation-state");

  brandIcon.append(createPiLogo());
  sessionsButton.append(createIcon("panel-left-close"));
  workspaceIcon.append(createIcon("folder"));
  presetIcon.append(createAgentPresetIcon());
  sessionsButton.addEventListener("click", callbacks.onToggleSessions);

  function render(state: TopNavigationState): void {
    const session = state.session;
    const titleText = session ? session.name || "未命名会话" : "选择一个会话";
    title.textContent = titleText;
    title.title = session ? titleText : "";
    workspaceIcon.hidden = !session?.projectPath;
    path.textContent = session?.projectPath ?? "创建或选择一个会话开始工作。";
    workspace.title = session?.projectPath ?? "";

    const presetText = session ? (state.presetName ?? "").trim() : "";
    preset.hidden = presetText.length === 0;
    if (presetText.length > 0) {
      presetName.textContent = presetText;
      preset.title = session?.tools?.length
        ? `${presetText} · ${session.tools.join(", ")}`
        : presetText;
    } else {
      presetName.textContent = "";
      preset.title = "";
    }

    const showState = Boolean(session) && session!.state !== "running";
    stateBadge.hidden = !showState;
    if (showState && session) {
      stateBadge.textContent = stateLabel(session.state);
      stateBadge.className = `top-navigation-state ${session.state}`;
    }
  }

  function setSessionsExpanded(expanded: boolean): void {
    const label = expanded ? "折叠会话面板" : "展开会话面板";
    sessionsButton.setAttribute("aria-label", label);
    sessionsButton.setAttribute("aria-expanded", expanded ? "true" : "false");
    sessionsButton.title = `${label} (Ctrl+B)`;
    sessionsButton.replaceChildren(createIcon(expanded ? "panel-left-close" : "panel-left-open"));
  }

  return {
    element,
    render,
    setSessionsExpanded,
    focusSessions() {
      sessionsButton.focus();
    },
  };
}
