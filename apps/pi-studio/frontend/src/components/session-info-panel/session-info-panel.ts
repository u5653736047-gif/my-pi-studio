import "./session-info-panel.css";

import { requiredElement } from "../../lib/dom";
import type { SessionMetrics } from "../../models/session";

export type SessionInfoPanelState = {
  placement: "center" | "bottom";
  metrics?: SessionMetrics;
};

export type SessionInfoPanelView = {
  element: HTMLElement;
  render(state: SessionInfoPanelState): void;
};

const fullTokenFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });

export function createSessionInfoPanel(composerElement: HTMLElement): SessionInfoPanelView {
  const element = document.createElement("section");
  element.className = "session-info-panel";
  element.setAttribute("aria-label", "会话信息和输入");
  element.innerHTML = `
    <div class="session-info-panel-metrics">
      <div class="session-info-panel-context" data-context>
        <span class="session-info-panel-label">上下文</span>
        <span class="session-info-panel-value session-info-panel-context-value" data-context-value>—</span>
        <span class="session-info-panel-progress" data-progress role="progressbar" aria-label="上下文使用量" aria-valuemin="0" aria-valuemax="100">
          <span class="session-info-panel-progress-fill" data-progress-fill></span>
        </span>
      </div>
      <div class="session-info-panel-stats">
        <div class="session-info-panel-stat session-info-panel-cache-stat">
          <span class="session-info-panel-label">缓存命中</span>
          <span class="session-info-panel-value session-info-panel-cache-value" data-cache-value tabindex="0" aria-describedby="session-info-panel-cache-tooltip">—</span>
          <div class="session-info-panel-cache-tooltip" id="session-info-panel-cache-tooltip" role="tooltip">
            <div class="session-info-panel-tooltip-row"><span>输入</span><strong data-token-input>—</strong></div>
            <div class="session-info-panel-tooltip-row"><span>输出</span><strong data-token-output>—</strong></div>
            <div class="session-info-panel-tooltip-row"><span>缓存读取</span><strong data-token-cache-read>—</strong></div>
            <div class="session-info-panel-tooltip-row"><span>缓存写入</span><strong data-token-cache-write>—</strong></div>
            <div class="session-info-panel-tooltip-row session-info-panel-tooltip-total"><span>总计</span><strong data-token-total>—</strong></div>
          </div>
        </div>
        <div class="session-info-panel-stat">
          <span class="session-info-panel-label">平均速率</span>
          <span class="session-info-panel-value" data-rate-value>—</span>
        </div>
      </div>
    </div>
  `;
  element.append(composerElement);

  const metricsElement = requiredElement<HTMLDivElement>(element, ".session-info-panel-metrics");
  const contextElement = requiredElement<HTMLDivElement>(element, "[data-context]");
  const contextValue = requiredElement<HTMLSpanElement>(element, "[data-context-value]");
  const progress = requiredElement<HTMLSpanElement>(element, "[data-progress]");
  const progressFill = requiredElement<HTMLSpanElement>(element, "[data-progress-fill]");
  const cacheValue = requiredElement<HTMLSpanElement>(element, "[data-cache-value]");
  const cacheTooltip = requiredElement<HTMLDivElement>(element, ".session-info-panel-cache-tooltip");
  const rateValue = requiredElement<HTMLSpanElement>(element, "[data-rate-value]");
  const tokenInput = requiredElement<HTMLElement>(element, "[data-token-input]");
  const tokenOutput = requiredElement<HTMLElement>(element, "[data-token-output]");
  const tokenCacheRead = requiredElement<HTMLElement>(element, "[data-token-cache-read]");
  const tokenCacheWrite = requiredElement<HTMLElement>(element, "[data-token-cache-write]");
  const tokenTotal = requiredElement<HTMLElement>(element, "[data-token-total]");

  function render(state: SessionInfoPanelState): void {
    element.classList.toggle("session-info-panel-centered", state.placement === "center");
    renderContext(state.metrics);
    renderTokenStats(state.metrics);
    metricsElement.classList.toggle("session-info-panel-metrics-empty", !state.metrics);
  }

  function renderContext(metrics: SessionMetrics | undefined): void {
    const percent = metrics?.context.percent ?? null;
    contextValue.textContent = contextText(metrics);
    const width = percent === null ? 0 : Math.max(0, Math.min(100, percent));
    progressFill.style.width = `${width}%`;
    if (percent === null) {
      progress.removeAttribute("aria-valuenow");
    } else {
      progress.setAttribute("aria-valuenow", width.toFixed(1));
    }
    const danger = percent !== null && percent > 90;
    const warning = !danger && percent !== null && percent > 70;
    contextElement.classList.toggle("session-info-panel-danger", danger);
    contextElement.classList.toggle("session-info-panel-warning", warning);
  }

  function renderTokenStats(metrics: SessionMetrics | undefined): void {
    const cacheHitRate = metrics?.cacheHitRatePercent ?? null;
    const averageRate = metrics?.averageOutputTokensPerSecond ?? null;
    cacheValue.textContent = cacheHitRate === null ? "—" : `${formatOneDecimal(cacheHitRate)}%`;
    cacheValue.tabIndex = metrics ? 0 : -1;
    cacheValue.classList.toggle("session-info-panel-cache-value-empty", !metrics);
    cacheTooltip.hidden = !metrics;
    if (metrics) {
      cacheValue.setAttribute("aria-describedby", "session-info-panel-cache-tooltip");
    } else {
      cacheValue.removeAttribute("aria-describedby");
    }
    rateValue.textContent = averageRate === null ? "—" : `${formatOneDecimal(averageRate)} token/s`;
    tokenInput.textContent = fullTokens(metrics?.tokens.input);
    tokenOutput.textContent = fullTokens(metrics?.tokens.output);
    tokenCacheRead.textContent = fullTokens(metrics?.tokens.cacheRead);
    tokenCacheWrite.textContent = fullTokens(metrics?.tokens.cacheWrite);
    tokenTotal.textContent = fullTokens(metrics?.tokens.total);
  }

  return { element, render };
}

function contextText(metrics: SessionMetrics | undefined): string {
  if (!metrics) return "—";
  const percent = metrics.context.percent;
  const percentText = percent === null ? "—" : `${formatOneDecimal(percent)}%`;
  if (metrics.context.window > 0) {
    if (metrics.context.tokens === null) return `未知/${compactTokens(metrics.context.window)}`;
    return `${percentText} · ${compactTokens(metrics.context.tokens)}/${compactTokens(metrics.context.window)}`;
  }
  return percent === null ? "—" : percentText;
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

function fullTokens(value: number | undefined): string {
  return value === undefined ? "—" : fullTokenFormat.format(value);
}
