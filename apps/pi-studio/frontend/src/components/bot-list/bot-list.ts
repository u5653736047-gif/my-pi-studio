import "./bot-list.css";

import { requiredElement } from "../../lib/dom";
import type { BotGroup, BotRoster } from "../../state/bots";
import { filterBotGroups } from "../../state/bots";
import {
  clampSidebarWidth,
  defaultSidebarWidth,
  maxSidebarWidth,
  parseStoredSidebarWidth,
  resolveSidebarDrag,
  SIDEBAR_MIN_WIDTH,
  sidebarWidthStorageKey,
} from "../../state/sidebar";
import { applyBotAvatar, createBotAvatar } from "../bot-avatar/bot-avatar";
import { createIcon } from "../icon/icon";

const collapseStorageKey = "pi-studio.sidebar-collapsed";
const groupCollapseStorageKey = "pi-studio.bot-list-groups-collapsed";

export type BotListCallbacks = {
  onCreate(): void;
  onSelect(sessionId: string): void;
  onCollapseChange?(collapsed: boolean): void;
};

export type BotListView = {
  element: HTMLElement;
  render(roster: BotRoster, selectedSessionId: string | null): void;
  focusSearch(): void;
  toggleCollapsed(): void;
  isCollapsed(): boolean;
};

type RowView = {
  button: HTMLButtonElement;
  avatar: HTMLSpanElement;
  nameEl: HTMLSpanElement;
  roleEl: HTMLSpanElement;
  unreadEl: HTMLSpanElement;
  statusEl: HTMLSpanElement;
  statusLabelEl: HTMLSpanElement;
};

type GroupView = {
  key: string;
  section: HTMLElement;
  toggle: HTMLButtonElement;
  nameEl: HTMLSpanElement;
  countEl: HTMLSpanElement;
  drawer: HTMLDivElement;
  items: HTMLDivElement;
  rows: Map<string, RowView>;
};

export function createBotList(callbacks: BotListCallbacks): BotListView {
  const element = document.createElement("aside");
  element.className = "sidebar";
  element.setAttribute("aria-label", "Bot 列表");
  element.innerHTML = `
    <div class="sidebar-content">
      <div class="bot-list-header">
        <strong class="bot-list-title">Bots</strong>
        <span class="bot-list-count">0</span>
      </div>
      <button class="bot-list-new" type="button" data-bot-list-action="create">
        <span class="bot-list-new-icon" aria-hidden="true"></span>
        <span>新建 Bot</span>
      </button>
      <div class="bot-list-search-section">
        <label class="bot-list-search-box">
          <span class="bot-list-search-icon" aria-hidden="true"></span>
          <input class="bot-list-search-input" type="search" placeholder="搜索 Bot 名称或角色" aria-label="搜索 Bot" autocomplete="off" spellcheck="false" />
        </label>
      </div>
      <div class="bot-list-groups"></div>
      <div class="bot-list-empty" hidden>没有匹配的 Bot。换个名称或角色试试。</div>
    </div>
    <div class="bot-list-resize-handle" role="separator" aria-orientation="vertical" aria-label="调整 Bot 列表宽度" title="拖动调整宽度，双击恢复默认"></div>
  `;

  const createButton = requiredElement<HTMLButtonElement>(element, "[data-bot-list-action='create']");
  const count = requiredElement<HTMLSpanElement>(element, ".bot-list-count");
  const search = requiredElement<HTMLInputElement>(element, ".bot-list-search-input");
  const groupsContainer = requiredElement<HTMLDivElement>(element, ".bot-list-groups");
  const empty = requiredElement<HTMLDivElement>(element, ".bot-list-empty");
  const resizeHandle = requiredElement<HTMLDivElement>(element, ".bot-list-resize-handle");

  requiredElement(element, ".bot-list-new-icon").append(createIcon("plus"));
  requiredElement(element, ".bot-list-search-icon").append(createIcon("search"));

  let currentRoster: BotRoster = { groups: [], bots: [], total: 0 };
  let selectedSessionId: string | null = null;
  let collapsed = readCollapsed();
  let storedWidth = readStoredWidth();
  let resizing = false;
  const collapsedGroupKeys = readCollapsedGroups();
  const groupViews = new Map<string, GroupView>();

  applyWidth();
  applyCollapsed();

  createButton.addEventListener("click", () => callbacks.onCreate());
  search.addEventListener("input", draw);
  resizeHandle.addEventListener("pointerdown", handleResizePointerDown);
  resizeHandle.addEventListener("dblclick", resetWidth);
  window.addEventListener("resize", () => {
    if (!resizing) applyWidth();
  });

  function render(roster: BotRoster, nextSelectedSessionId: string | null): void {
    currentRoster = roster;
    selectedSessionId = nextSelectedSessionId;
    draw();
  }

  function toggleCollapsed(): void {
    setCollapsed(!collapsed);
  }

  function setCollapsed(value: boolean): void {
    if (collapsed === value) return;
    collapsed = value;
    applyCollapsed();
    try {
      window.localStorage.setItem(collapseStorageKey, collapsed ? "1" : "0");
    } catch {}
    callbacks.onCollapseChange?.(collapsed);
  }

  function applyCollapsed(): void {
    element.classList.toggle("collapsed", collapsed);
    element.toggleAttribute("inert", collapsed);
    element.setAttribute("aria-hidden", collapsed ? "true" : "false");
  }

  function readCollapsed(): boolean {
    try {
      return window.localStorage.getItem(collapseStorageKey) === "1";
    } catch {
      return false;
    }
  }

  function readCollapsedGroups(): Set<string> {
    try {
      const raw = window.localStorage.getItem(groupCollapseStorageKey);
      if (!raw) return new Set();
      const value = JSON.parse(raw) as unknown;
      if (!Array.isArray(value)) return new Set();
      return new Set(value.filter((item): item is string => typeof item === "string"));
    } catch {
      return new Set();
    }
  }

  function writeCollapsedGroups(): void {
    try {
      window.localStorage.setItem(groupCollapseStorageKey, JSON.stringify([...collapsedGroupKeys]));
    } catch {}
  }

  function toggleGroup(key: string): void {
    if (collapsedGroupKeys.has(key)) collapsedGroupKeys.delete(key);
    else collapsedGroupKeys.add(key);
    writeCollapsedGroups();
    draw();
  }

  function clearGroupViews(): void {
    for (const view of groupViews.values()) view.section.remove();
    groupViews.clear();
    groupsContainer.replaceChildren();
  }

  function draw(): void {
    const query = search.value.trim();
    const searching = query.length > 0;
    const groups = filterBotGroups(currentRoster.groups, query);
    count.textContent = String(currentRoster.total);

    if (groups.length === 0) {
      clearGroupViews();
      empty.hidden = false;
      empty.textContent = currentRoster.total === 0
        ? "还没有 Bot。点击「新建 Bot」开始。"
        : "没有匹配的 Bot。换个名称或角色试试。";
      return;
    }
    empty.hidden = true;

    const desiredSections: HTMLElement[] = [];
    const renderedKeys = new Set<string>();
    for (const group of groups) {
      renderedKeys.add(group.key);
      let view = groupViews.get(group.key);
      if (!view) {
        view = createGroupView(group);
        groupViews.set(group.key, view);
      }
      updateGroupView(view, group, searching);
      desiredSections.push(view.section);
    }
    for (const [key, view] of groupViews) {
      if (renderedKeys.has(key)) continue;
      view.section.remove();
      groupViews.delete(key);
    }
    syncChildOrder(groupsContainer, desiredSections);
  }

  function createGroupView(group: BotGroup): GroupView {
    const section = document.createElement("section");
    section.className = "bot-list-group";
    section.dataset.botGroup = group.key;

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "bot-list-group-toggle";

    const chevron = document.createElement("span");
    chevron.className = "bot-list-group-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.append(createIcon("chevron-right"));

    const nameEl = document.createElement("span");
    nameEl.className = "bot-list-group-name";

    const countEl = document.createElement("span");
    countEl.className = "bot-list-group-count";

    toggle.append(chevron, nameEl, countEl);

    const drawer = document.createElement("div");
    drawer.className = "bot-list-group-drawer";
    drawer.setAttribute("aria-hidden", "true");
    drawer.toggleAttribute("inert", true);

    const items = document.createElement("div");
    items.className = "bot-list-group-items";

    drawer.append(items);
    section.append(toggle, drawer);

    const key = group.key;
    toggle.addEventListener("click", () => toggleGroup(key));

    return { key, section, toggle, nameEl, countEl, drawer, items, rows: new Map() };
  }

  function updateGroupView(view: GroupView, group: BotGroup, searching: boolean): void {
    const expanded = searching || !collapsedGroupKeys.has(group.key);
    view.toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    view.toggle.setAttribute("aria-label", `${group.name}，${group.bots.length} 个 Bot`);
    view.toggle.title = group.name;
    view.nameEl.textContent = group.name;
    view.countEl.textContent = String(group.bots.length);
    view.drawer.classList.toggle("expanded", expanded);
    view.drawer.setAttribute("aria-hidden", expanded ? "false" : "true");
    view.drawer.toggleAttribute("inert", !expanded);

    const desiredRows: HTMLElement[] = [];
    const visibleIds = new Set<string>();
    for (const bot of group.bots) {
      visibleIds.add(bot.id);
      let row = view.rows.get(bot.id);
      if (!row) {
        row = createRowView(bot);
        view.rows.set(bot.id, row);
      }
      updateRowView(row, bot);
      desiredRows.push(row.button);
    }
    for (const [id, row] of view.rows) {
      if (visibleIds.has(id)) continue;
      row.button.remove();
      view.rows.delete(id);
    }
    syncChildOrder(view.items, desiredRows);
  }

  function createRowView(initial: { id: string }): RowView {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bot-list-item";

    const avatar = createBotAvatar({ tone: "blue", icon: "sparkles", size: "lg" });

    const main = document.createElement("span");
    main.className = "bot-list-item-main";

    const top = document.createElement("span");
    top.className = "bot-list-item-top";

    const nameEl = document.createElement("span");
    nameEl.className = "bot-list-item-name";

    const roleEl = document.createElement("span");
    roleEl.className = "bot-list-item-role";

    const tail = document.createElement("span");
    tail.className = "bot-list-item-tail";

    const unreadEl = document.createElement("span");
    unreadEl.className = "bot-list-unread";
    unreadEl.title = "有新内容";
    unreadEl.setAttribute("aria-hidden", "true");

    const statusEl = document.createElement("span");
    statusEl.className = "bot-list-status";
    const statusDot = document.createElement("span");
    statusDot.className = "bot-list-status-dot";
    statusDot.setAttribute("aria-hidden", "true");
    const statusLabelEl = document.createElement("span");
    statusLabelEl.className = "bot-list-status-label";
    statusEl.append(statusDot, statusLabelEl);

    tail.append(unreadEl, statusEl);
    top.append(nameEl, roleEl, tail);
    main.append(top);
    button.append(avatar, main);

    const { id } = initial;
    button.addEventListener("click", () => callbacks.onSelect(id));

    return { button, avatar, nameEl, roleEl, unreadEl, statusEl, statusLabelEl };
  }

  function updateRowView(row: RowView, bot: BotGroup["bots"][number]): void {
    const active = bot.id === selectedSessionId;
    row.button.dataset.botId = bot.id;
    row.button.classList.toggle("active", active);
    if (active) row.button.setAttribute("aria-current", "true");
    else row.button.removeAttribute("aria-current");
    row.button.setAttribute(
      "aria-label",
      `${bot.name}，${bot.role}，${bot.statusLabel}${bot.unread ? "，有新内容" : ""}`,
    );
    row.button.title = `${bot.name} · ${bot.role}`;
    applyBotAvatar(row.avatar, bot.tone, bot.icon);
    row.nameEl.textContent = bot.name;
    row.roleEl.textContent = bot.role;
    row.roleEl.title = bot.role;
    row.unreadEl.hidden = !bot.unread;
    row.statusEl.dataset.status = bot.status;
    row.statusLabelEl.textContent = bot.statusLabel;
  }

  function currentAppliedWidth(): number {
    const viewportWidth = window.innerWidth;
    if (storedWidth === null) return defaultSidebarWidth(viewportWidth);
    return clampSidebarWidth(storedWidth, viewportWidth);
  }

  function applyWidth(overrideWidth?: number): void {
    const viewportWidth = window.innerWidth;
    const width = overrideWidth !== undefined
      ? clampSidebarWidth(overrideWidth, viewportWidth)
      : storedWidth !== null
        ? clampSidebarWidth(storedWidth, viewportWidth)
        : null;
    if (width !== null) {
      element.style.setProperty("--sidebar-width", `${width}px`);
    } else {
      element.style.removeProperty("--sidebar-width");
    }
    const effective = width ?? defaultSidebarWidth(viewportWidth);
    resizeHandle.setAttribute("aria-valuemin", String(SIDEBAR_MIN_WIDTH));
    resizeHandle.setAttribute("aria-valuemax", String(maxSidebarWidth(viewportWidth)));
    resizeHandle.setAttribute("aria-valuenow", String(effective));
  }

  function readStoredWidth(): number | null {
    try {
      return parseStoredSidebarWidth(window.localStorage.getItem(sidebarWidthStorageKey));
    } catch {
      return null;
    }
  }

  function writeStoredWidth(width: number | null): void {
    try {
      if (width === null) window.localStorage.removeItem(sidebarWidthStorageKey);
      else window.localStorage.setItem(sidebarWidthStorageKey, String(width));
    } catch {}
  }

  function resetWidth(): void {
    storedWidth = null;
    writeStoredWidth(null);
    applyWidth();
  }

  function handleResizePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || collapsed || resizing) return;
    event.preventDefault();
    resizing = true;
    const startLeft = element.getBoundingClientRect().left;
    const widthBeforeDrag = storedWidth;
    let previewCollapsed = false;
    let activeWidth = currentAppliedWidth();
    let moved = false;

    element.classList.add("resizing");
    document.documentElement.classList.add("is-resizing-sidebar");

    const onPointerMove = (moveEvent: PointerEvent) => {
      moved = true;
      const rawWidth = moveEvent.clientX - startLeft;
      const outcome = resolveSidebarDrag(rawWidth, window.innerWidth, previewCollapsed);
      previewCollapsed = outcome.collapsed;
      element.classList.toggle("collapse-preview", previewCollapsed);
      if (!previewCollapsed) {
        activeWidth = outcome.width;
        applyWidth(activeWidth);
      }
    };

    const finishResize = (cancelled = false) => {
      if (!resizing) return;
      resizing = false;
      element.classList.remove("resizing", "collapse-preview");
      document.documentElement.classList.remove("is-resizing-sidebar");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("blur", onPointerCancel);

      if (cancelled || !moved) {
        storedWidth = widthBeforeDrag;
        applyWidth();
        return;
      }
      if (previewCollapsed) {
        storedWidth = widthBeforeDrag;
        applyWidth();
        setCollapsed(true);
        return;
      }
      storedWidth = activeWidth;
      writeStoredWidth(storedWidth);
      applyWidth();
    };

    const onPointerUp = () => finishResize(false);
    const onPointerCancel = () => finishResize(true);

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("blur", onPointerCancel);
  }

  return {
    element,
    render,
    toggleCollapsed,
    isCollapsed() {
      return collapsed;
    },
    focusSearch() {
      setCollapsed(false);
      search.focus();
      search.select();
    },
  };
}

function syncChildOrder(container: HTMLElement, desired: readonly HTMLElement[]): void {
  let index = 0;
  for (const node of desired) {
    const current = container.children.item(index);
    if (current !== node) container.insertBefore(node, current);
    index += 1;
  }
  while (container.children.length > desired.length) {
    container.lastElementChild?.remove();
  }
}
