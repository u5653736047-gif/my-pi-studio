import "./right-sidebar-info.css";

import type { SessionMetrics } from "../../models/session";
import type { ConversationEntry } from "../../state/conversation";
import {
  buildContextUsage,
  type ContextUsage,
  type ContextUsageCategory,
  type ContextUsageRow,
} from "../../state/context-usage";
import { createIcon } from "../icon/icon";

export type RightSidebarInfoState = {
  /** Display name of the model the session uses. */
  model: string;
  thinkingLevel: string;
  terminal: string;
  createdAt: string;
  /** Workspace AGENTS.md when the workspace has one. */
  agentsPath: string | null;
  metrics?: SessionMetrics;
  entries: readonly ConversationEntry[];
};

export type RightSidebarInfoCallbacks = {
  onOpenFile(path: string): void;
};

export type RightSidebarInfoView = {
  element: HTMLElement;
  render(state: RightSidebarInfoState): void;
};

function compactTokens(value: number): string {
  const absolute = Math.abs(value);
  if (absolute < 1000) return String(Math.round(value));
  if (absolute < 1_000_000) return `${trimNumber(value / 1000)}K`;
  return `${trimNumber(value / 1_000_000)}M`;
}

function trimNumber(value: number): string {
  return value.toFixed(1).replace(/\.0$/, "");
}

function shareText(share: number): string {
  return `${share.toFixed(1)}%`;
}

const thinkingLevelNames: Readonly<Record<string, string>> = {
  off: "关闭",
  none: "关闭",
  minimal: "最低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "很高",
  max: "最高",
};

function thinkingLevelName(value: string): string {
  if (!value) return "默认";
  return thinkingLevelNames[value.toLowerCase()] ?? value;
}

function formatCreatedAt(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return value || "未知";
  const date = new Date(time);
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function createRightSidebarInfo(callbacks: RightSidebarInfoCallbacks): RightSidebarInfoView {
  const element = document.createElement("div");
  element.className = "right-sidebar-view right-sidebar-info";
  element.setAttribute("aria-label", "会话信息");
  element.hidden = true;

  const scroll = document.createElement("div");
  scroll.className = "right-sidebar-scroll app-scrollbar-vertical right-sidebar-info-scroll";
  element.append(scroll);

  const expanded = new Set<string>();
  let lastState: RightSidebarInfoState | null = null;

  function createSection(title: string, hint: string): HTMLElement {
    const section = document.createElement("section");
    section.className = "right-sidebar-info-section";
    const head = document.createElement("div");
    head.className = "right-sidebar-info-section-head";
    const name = document.createElement("span");
    name.className = "right-sidebar-info-section-title";
    name.textContent = title;
    head.append(name);
    if (hint) {
      const hintText = document.createElement("span");
      hintText.className = "right-sidebar-info-section-hint";
      hintText.textContent = hint;
      head.append(hintText);
    }
    section.append(head);
    return section;
  }

  function createRow(
    category: string,
    name: string,
    row: ContextUsageRow,
    expandable: boolean,
  ): HTMLElement {
    const el = document.createElement(expandable ? "button" : "div");
    el.className = `right-sidebar-info-row${expandable ? "" : " flat"}`;
    if (el instanceof HTMLButtonElement) el.type = "button";

    const swatch = document.createElement("span");
    swatch.className = "right-sidebar-info-swatch";
    swatch.dataset.category = category;

    const label = document.createElement("span");
    label.className = "right-sidebar-info-name";
    if (expandable) {
      const chevron = document.createElement("span");
      chevron.className = "right-sidebar-info-chevron";
      chevron.setAttribute("aria-hidden", "true");
      chevron.append(createIcon("chevron-right"));
      label.append(chevron);
    }
    const text = document.createElement("span");
    text.textContent = name;
    label.append(text);

    const value = document.createElement("span");
    value.className = "right-sidebar-info-value";
    value.textContent = compactTokens(row.tokens);
    const share = document.createElement("span");
    share.className = "right-sidebar-info-share";
    share.textContent = shareText(row.share);

    el.append(swatch, label, value, share);
    return el;
  }

  function createCategoryRow(category: ContextUsageCategory): HTMLElement {
    const group = document.createElement("div");
    group.className = "right-sidebar-info-row-group";
    const expandable = category.rows.length > 0;
    const row = createRow(category.id, category.name, category, expandable);
    if (row instanceof HTMLButtonElement) {
      const open = expanded.has(category.id);
      row.classList.toggle("open", open);
      row.setAttribute("aria-expanded", String(open));
      row.addEventListener("click", () => {
        if (expanded.has(category.id)) expanded.delete(category.id);
        else expanded.add(category.id);
        if (lastState) render(lastState);
      });
    }
    group.append(row);
    if (!expandable || !expanded.has(category.id)) return group;

    const sub = document.createElement("div");
    sub.className = "right-sidebar-info-sub";
    for (const item of category.rows) {
      const subRow = document.createElement("div");
      subRow.className = "right-sidebar-info-sub-row";
      const subName = document.createElement("span");
      subName.className = "right-sidebar-info-sub-name";
      subName.textContent = item.name;
      const subValue = document.createElement("span");
      subValue.className = "right-sidebar-info-sub-value";
      subValue.textContent = compactTokens(item.tokens);
      const subShare = document.createElement("span");
      subShare.className = "right-sidebar-info-sub-share";
      subShare.textContent = shareText(item.share);
      subRow.append(subName, subValue, subShare);
      sub.append(subRow);
    }
    group.append(sub);
    return group;
  }

  function createUsageSection(usage: ContextUsage): HTMLElement {
    const section = createSection("上下文占用", "按会话内容估算");

    const total = document.createElement("div");
    total.className = "right-sidebar-info-total";
    const percent = document.createElement("span");
    percent.className = "right-sidebar-info-percent";
    const percentValue = document.createElement("span");
    percentValue.textContent = usage.percent === null ? "—" : usage.percent.toFixed(1);
    const percentUnit = document.createElement("small");
    percentUnit.textContent = "%";
    percent.append(percentValue, percentUnit);
    const size = document.createElement("span");
    size.className = "right-sidebar-info-size";
    size.textContent = usage.window > 0
      ? `${compactTokens(usage.tokens)} / ${compactTokens(usage.window)}`
      : `${compactTokens(usage.tokens)} / 窗口未知`;
    total.append(percent, size);
    section.append(total);

    const bar = document.createElement("div");
    bar.className = "right-sidebar-info-bar";
    for (const category of usage.categories) {
      if (category.tokens <= 0) continue;
      const segment = document.createElement("span");
      segment.className = "right-sidebar-info-segment";
      segment.dataset.category = category.id;
      segment.style.width = `${Math.max(0, Math.min(100, category.share))}%`;
      bar.append(segment);
    }
    if (usage.free.tokens > 0) {
      const free = document.createElement("span");
      free.className = "right-sidebar-info-segment free";
      free.style.width = `${Math.max(0, Math.min(100, usage.free.share))}%`;
      bar.append(free);
    }
    section.append(bar);

    const rows = document.createElement("div");
    rows.className = "right-sidebar-info-rows";
    for (const category of usage.categories) rows.append(createCategoryRow(category));
    rows.append(createRow("free", usage.free.name, usage.free, false));
    section.append(rows);
    return section;
  }

  function createCard(label: string, value: number | null, unit: string, rate: boolean): HTMLElement {
    const card = document.createElement("div");
    card.className = "right-sidebar-info-card";
    const labelEl = document.createElement("div");
    labelEl.className = "right-sidebar-info-card-label";
    labelEl.textContent = label;
    const valueEl = document.createElement("div");
    valueEl.className = "right-sidebar-info-card-value";
    const number = document.createElement("span");
    number.textContent = value === null ? "—" : rate ? trimNumber(value) : compactTokens(value);
    valueEl.append(number);
    if (unit) {
      const unitEl = document.createElement("small");
      unitEl.textContent = unit;
      valueEl.append(unitEl);
    }
    card.append(labelEl, valueEl);
    return card;
  }

  function createRateSection(metrics?: SessionMetrics): HTMLElement {
    const section = createSection("Token 速率", "");
    const cards = document.createElement("div");
    cards.className = "right-sidebar-info-cards";
    cards.append(
      createCard("平均输出速率", metrics?.averageOutputTokensPerSecond ?? null, "tok/s", true),
      createCard("缓存命中", metrics?.cacheHitRatePercent ?? null, "%", true),
      createCard("输出 token", metrics?.tokens.output ?? null, "", false),
      createCard("缓存读取 token", metrics?.tokens.cacheRead ?? null, "", false),
    );
    section.append(cards);
    return section;
  }

  function createKvRow(label: string, value: string, mono = false): HTMLElement {
    const row = document.createElement("div");
    row.className = "right-sidebar-info-kv-row";
    const name = document.createElement("span");
    name.textContent = label;
    const valueEl = document.createElement("b");
    if (mono) valueEl.classList.add("mono");
    valueEl.textContent = value;
    row.append(name, valueEl);
    return row;
  }

  function createAgentsRow(path: string | null): HTMLElement {
    const row = document.createElement("div");
    row.className = "right-sidebar-info-kv-row";
    const name = document.createElement("span");
    name.textContent = "工作区 AGENTS.md";
    if (!path) {
      const missing = document.createElement("b");
      missing.textContent = "未找到";
      row.append(name, missing);
      return row;
    }
    const open = document.createElement("button");
    open.type = "button";
    open.className = "right-sidebar-info-link";
    open.textContent = "打开";
    open.addEventListener("click", () => callbacks.onOpenFile(path));
    row.append(name, open);
    return row;
  }

  function createSessionSection(state: RightSidebarInfoState, usage: ContextUsage): HTMLElement {
    const section = createSection("本会话", "");
    const kv = document.createElement("div");
    kv.className = "right-sidebar-info-kv";
    kv.append(
      createKvRow("模型", state.model || "默认模型"),
      createKvRow("思考强度", thinkingLevelName(state.thinkingLevel)),
      createKvRow("上下文窗口", usage.window > 0 ? compactTokens(usage.window) : "未知"),
      createKvRow("消息 / 工具调用", `${usage.messageCount} 条 / ${usage.toolCallCount} 次`),
      createKvRow("终端", state.terminal || "跟随 Pi 默认", true),
      createAgentsRow(state.agentsPath),
      createKvRow("创建时间", formatCreatedAt(state.createdAt)),
    );
    section.append(kv);
    return section;
  }

  function render(state: RightSidebarInfoState): void {
    lastState = state;
    const usage = buildContextUsage(state.entries, state.metrics);
    scroll.replaceChildren(
      createUsageSection(usage),
      createRateSection(state.metrics),
      createSessionSection(state, usage),
    );
  }

  return { element, render };
}
