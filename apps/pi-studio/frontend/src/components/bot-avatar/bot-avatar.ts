import "./bot-avatar.css";

import type { BotAvatarIcon, BotTone } from "../../state/bots";
import { createIcon } from "../icon/icon";

export type BotAvatarSize = "sm" | "md" | "lg";

export type BotAvatarOptions = {
  tone: BotTone;
  icon: BotAvatarIcon;
  size?: BotAvatarSize;
  className?: string;
  decorative?: boolean;
};

export function createBotAvatar(options: BotAvatarOptions): HTMLSpanElement {
  const element = document.createElement("span");
  element.className = `bot-avatar bot-avatar--${options.size ?? "md"}${options.className ? ` ${options.className}` : ""}`;
  element.dataset.tone = options.tone;
  element.dataset.botAvatarIcon = options.icon;
  if (options.decorative !== false) element.setAttribute("aria-hidden", "true");
  element.append(createIcon(options.icon));
  return element;
}

export function applyBotAvatar(
  element: HTMLElement,
  tone: BotTone,
  icon: BotAvatarIcon,
): void {
  element.dataset.tone = tone;
  if (element.dataset.botAvatarIcon === icon && element.firstElementChild) return;
  element.dataset.botAvatarIcon = icon;
  element.replaceChildren(createIcon(icon));
}
