import "./setup-banner.css";

import { requiredElement } from "../../lib/dom";
import { applyBudouxToHeading } from "../../lib/typography";

export type SetupBannerCallbacks = {
  onConfigure(): void;
  onUseTestModel(): void;
};

export type SetupBannerView = {
  element: HTMLElement;
};

export function createSetupBanner(callbacks: SetupBannerCallbacks): SetupBannerView {
  const element = document.createElement("section");
  element.className = "setup-banner";
  element.innerHTML = `
    <h2 class="setup-banner-title">先配置模型服务</h2>
    <p class="setup-banner-body">Pi Studio 需要真实的模型服务来完成实际任务。测试模型只用于验证应用本身。</p>
    <div class="setup-banner-actions">
      <button class="button primary" type="button" data-setup-banner-configure>配置模型服务</button>
      <button class="button subtle" type="button" data-setup-banner-test>使用测试模型</button>
    </div>
  `;

  const title = requiredElement<HTMLHeadingElement>(element, ".setup-banner-title");
  applyBudouxToHeading(title);
  const configureButton = requiredElement<HTMLButtonElement>(element, "[data-setup-banner-configure]");
  const testButton = requiredElement<HTMLButtonElement>(element, "[data-setup-banner-test]");

  configureButton.addEventListener("click", () => callbacks.onConfigure());
  testButton.addEventListener("click", () => callbacks.onUseTestModel());

  return { element };
}
