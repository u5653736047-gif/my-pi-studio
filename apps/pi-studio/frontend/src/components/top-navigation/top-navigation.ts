import "./top-navigation.css";

import { requiredElement } from "../../lib/dom";
import type { BotAvatarIcon, BotStatus, BotTone } from "../../state/bots";
import { applyBotAvatar, createBotAvatar } from "../bot-avatar/bot-avatar";
import { createIcon } from "../icon/icon";
import { createPiLogo } from "../pi-logo/pi-logo";

export type TopNavigationBot = {
  name: string;
  role: string;
  tone: BotTone;
  icon: BotAvatarIcon;
  status: BotStatus;
  statusLabel: string;
};

export type TopNavigationCallbacks = {
  onToggleBots(): void;
};

export type TopNavigationState = {
  /** 当前 Bot（选中会话或新建草稿）的身份；没有会话和草稿时为空。 */
  bot?: TopNavigationBot;
};

export type TopNavigationView = {
  element: HTMLElement;
  render(state: TopNavigationState): void;
  setBotsExpanded(expanded: boolean): void;
  focusBots(): void;
};

export function createTopNavigation(callbacks: TopNavigationCallbacks): TopNavigationView {
  const element = document.createElement("nav");
  element.className = "top-navigation";
  element.setAttribute("aria-label", "顶部导航");

  const leading = document.createElement("div");
  leading.className = "top-navigation-leading";
  leading.innerHTML = `
    <span class="top-navigation-brand" title="Pi Studio">
      <span class="top-navigation-brand-icon" aria-hidden="true"></span>
      <span class="top-navigation-brand-name">Pi Studio</span>
    </span>
    <button class="top-navigation-button" type="button" data-top-navigation-action="bots" aria-label="折叠 Bot 列表" aria-expanded="true" title="折叠 Bot 列表 (Ctrl+B)"></button>
  `;

  const bot = document.createElement("div");
  bot.className = "top-navigation-bot";
  bot.setAttribute("aria-live", "polite");
  bot.hidden = true;
  bot.innerHTML = `
    <span class="top-navigation-bot-avatar-slot" aria-hidden="true"></span>
    <strong class="top-navigation-bot-name"></strong>
    <span class="top-navigation-bot-meta">
      <span class="top-navigation-bot-role"></span>
      <span class="top-navigation-bot-sep" aria-hidden="true">·</span>
      <span class="top-navigation-bot-state" data-status="idle">
        <span class="top-navigation-bot-state-dot" aria-hidden="true"></span>
        <span class="top-navigation-bot-state-label"></span>
      </span>
    </span>
  `;

  const trailing = document.createElement("div");
  trailing.className = "top-navigation-trailing";

  element.append(leading, bot, trailing);

  const brandIcon = requiredElement<HTMLElement>(element, ".top-navigation-brand-icon");
  const botsButton = requiredElement<HTMLButtonElement>(element, "[data-top-navigation-action='bots']");
  const avatarSlot = requiredElement<HTMLElement>(element, ".top-navigation-bot-avatar-slot");
  const botName = requiredElement<HTMLElement>(element, ".top-navigation-bot-name");
  const botRole = requiredElement<HTMLElement>(element, ".top-navigation-bot-role");
  const botState = requiredElement<HTMLElement>(element, ".top-navigation-bot-state");
  const botStateLabel = requiredElement<HTMLElement>(element, ".top-navigation-bot-state-label");

  brandIcon.append(createPiLogo());
  botsButton.append(createIcon("panel-left-close"));
  const avatar = createBotAvatar({ tone: "blue", icon: "sparkles", size: "sm" });
  avatarSlot.append(avatar);
  botsButton.addEventListener("click", callbacks.onToggleBots);

  function render(state: TopNavigationState): void {
    const current = state.bot;
    bot.hidden = !current;
    if (!current) {
      botName.textContent = "";
      botName.title = "";
      botRole.textContent = "";
      botRole.title = "";
      botStateLabel.textContent = "";
      bot.removeAttribute("aria-label");
      return;
    }
    applyBotAvatar(avatar, current.tone, current.icon);
    botName.textContent = current.name;
    botName.title = current.name;
    botRole.textContent = current.role;
    botRole.title = current.role;
    botState.dataset.status = current.status;
    botStateLabel.textContent = current.statusLabel;
    bot.setAttribute("aria-label", `${current.name}，${current.role}，${current.statusLabel}`);
  }

  function setBotsExpanded(expanded: boolean): void {
    const label = expanded ? "折叠 Bot 列表" : "展开 Bot 列表";
    botsButton.setAttribute("aria-label", label);
    botsButton.setAttribute("aria-expanded", expanded ? "true" : "false");
    botsButton.title = `${label} (Ctrl+B)`;
    botsButton.replaceChildren(createIcon(expanded ? "panel-left-close" : "panel-left-open"));
  }

  return {
    element,
    render,
    setBotsExpanded,
    focusBots() {
      botsButton.focus();
    },
  };
}
