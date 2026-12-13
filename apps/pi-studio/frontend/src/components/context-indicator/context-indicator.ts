import "./context-indicator.css";

import { requiredElement } from "../../lib/dom";
import type { SessionMetrics } from "../../models/session";

export type ContextIndicatorState = {
  metrics?: SessionMetrics;
};

export type ContextIndicatorCallbacks = {
  /** Opens the session information page. */
  onOpenDetails?(): void;
};

export type ContextIndicatorView = {
  element: HTMLElement;
  render(state: ContextIndicatorState): void;
};

const fullTokenFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });

export function createContextIndicator(callbacks: ContextIndicatorCallbacks = {}): ContextIndicatorView {
  const element = document.createElement("span");
  element.className = "context-indicator";
  element.hidden = true;
  element.innerHTML = `
    <button class="context-indicator-trigger" type="button" data-context-trigger aria-describedby="context-indicator-popover" aria-label="上下文使用量">
      <svg class="context-indicator-ring" viewBox="0 0 20 20" aria-hidden="true">
        <circle class="context-indicator-ring-track" cx="10" cy="10" r="8"></circle>
        <circle class="context-indicator-ring-arc" cx="10" cy="10" r="8" pathLength="100"></circle>
      </svg>
    </button>
    <div class="context-indicator-popover" id="context-indicator-popover" data-context-popover role="tooltip">
      <div class="context-indicator-summary">
        <div class="context-indicator-summary-head">
          <span class="context-indicator-title">上下文</span>
          <span class="context-indicator-percent" data-context-percent>—</span>
        </div>
        <span class="context-indicator-progress" data-context-progress role="progressbar" aria-label="上下文使用量" aria-valuemin="0" aria-valuemax="100">
          <span class="context-indicator-progress-fill" data-context-progress-fill></span>
        </span>
        <div class="context-indicator-usage">
          <span data-context-usage>—</span>
          <span class="context-indicator-rest" data-context-rest></span>
        </div>
      </div>
      <div class="context-indicator-section">
        <div class="context-indicator-row"><span>缓存命中率</span><strong data-cache-value>—</strong></div>
        <div class="context-indicator-row"><span>平均速率</span><strong data-rate-value>—</strong></div>
      </div>
      <div class="context-indicator-section">
        <div class="context-indicator-row"><span>输入 · 缓存命中</span><strong data-token-cache-read>—</strong></div>
        <div class="context-indicator-row"><span>输入 · 缓存未命中</span><strong data-token-input>—</strong></div>
        <div class="context-indicator-row"><span>输出</span><strong data-token-output>—</strong></div>
        <div class="context-indicator-row"><span>输入 · 需新建缓存</span><strong data-token-cache-write>—</strong></div>
      </div>
    </div>
  `;

  if (callbacks.onOpenDetails) {
    const details = document.createElement("button");
    details.type = "button";
    details.className = "context-indicator-details";
    details.textContent = "查看详细占用";
    details.addEventListener("click", () => callbacks.onOpenDetails?.());
    requiredElement(element, "[data-context-popover]").append(details);
  }

  const trigger = requiredElement<HTMLButtonElement>(element, "[data-context-trigger]");
  const ringArc = requiredElement<SVGCircleElement>(element, ".context-indicator-ring-arc");
  const progress = requiredElement<HTMLSpanElement>(element, "[data-context-progress]");
  const progressFill = requiredElement<HTMLSpanElement>(element, "[data-context-progress-fill]");
  const percentValue = requiredElement<HTMLSpanElement>(element, "[data-context-percent]");
  const usageValue = requiredElement<HTMLSpanElement>(element, "[data-context-usage]");
  const restValue = requiredElement<HTMLSpanElement>(element, "[data-context-rest]");
  const cacheValue = requiredElement<HTMLElement>(element, "[data-cache-value]");
  const rateValue = requiredElement<HTMLElement>(element, "[data-rate-value]");
  const tokenCacheRead = requiredElement<HTMLElement>(element, "[data-token-cache-read]");
  const tokenInput = requiredElement<HTMLElement>(element, "[data-token-input]");
  const tokenOutput = requiredElement<HTMLElement>(element, "[data-token-output]");
  const tokenCacheWrite = requiredElement<HTMLElement>(element, "[data-token-cache-write]");

  function render(state: ContextIndicatorState): void {
    const metrics = state.metrics;
    element.hidden = !metrics;
    if (!metrics) return;
    renderContext(metrics);
    renderTokenStats(metrics);
  }

  function renderContext(metrics: SessionMetrics): void {
    const percent = metrics.context.percent;
    const width = percent === null ? 0 : Math.max(0, Math.min(100, percent));
    const percentText = percent === null ? "—" : `${formatOneDecimal(percent)}%`;
    const danger = percent !== null && percent > 90;
    const warning = !danger && percent !== null && percent > 70;
    element.dataset.level = danger ? "danger" : warning ? "warning" : "normal";
    ringArc.style.strokeDashoffset = String(100 - width);
    ringArc.style.opacity = width > 0 ? "1" : "0";
    progressFill.style.width = `${width}%`;
    progress.setAttribute("aria-valuenow", width.toFixed(1));
    percentValue.textContent = percentText;
    usageValue.textContent = usageText(metrics);
    restValue.textContent = restText(metrics);
    trigger.setAttribute("aria-label", `上下文使用 ${percentText}`);
  }

  function renderTokenStats(metrics: SessionMetrics): void {
    const cacheHitRate = metrics.cacheHitRatePercent;
    const averageRate = metrics.averageOutputTokensPerSecond;
    cacheValue.textContent = cacheHitRate === null ? "—" : `${formatOneDecimal(cacheHitRate)}%`;
    rateValue.textContent = averageRate === null ? "—" : `${formatOneDecimal(averageRate)}\u00A0token/s`;
    tokenCacheRead.textContent = fullTokens(metrics.tokens.cacheRead);
    tokenInput.textContent = fullTokens(metrics.tokens.input);
    tokenOutput.textContent = fullTokens(metrics.tokens.output);
    tokenCacheWrite.textContent = fullTokens(metrics.tokens.cacheWrite);
  }

  return { element, render };
}

function usageText(metrics: SessionMetrics): string {
  const { tokens, window: contextWindow } = metrics.context;
  if (contextWindow <= 0) return "上下文窗口未知";
  return `${tokens === null ? "未知" : compactTokens(tokens)} / ${compactTokens(contextWindow)}\u00A0tokens`;
}

function restText(metrics: SessionMetrics): string {
  const { tokens, window: contextWindow } = metrics.context;
  if (tokens === null || contextWindow <= 0) return "";
  return `剩余\u00A0${compactTokens(Math.max(0, contextWindow - tokens))}`;
}

function formatOneDecimal(value: number): string {
  return value.toFixed(1).replace(/\.0$/, "");
}

function compactTokens(value: number): string {
  const absolute = Math.abs(value);
  if (absolute < 1000) return String(Math.round(value));
  if (absolute < 100000) return `${trimNumber(value / 1000)}k`;
  if (absolute < 1000000) return `${Math.round(value / 1000)}k`;
  if (absolute < 10000000) return `${trimNumber(value / 1000000)}M`;
  return `${Math.round(value / 1000000)}M`;
}

function trimNumber(value: number): string {
  return value.toFixed(1).replace(/\.0$/, "");
}

function fullTokens(value: number): string {
  return fullTokenFormat.format(value);
}
