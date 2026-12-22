import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { build } from "vite";

const output = await mkdtemp(join(tmpdir(), "pi-sidebar-test-"));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
let browser;
let server;
let passed = false;
try {
  await build({ root: resolve("frontend/tests"), logLevel: "error", build: { outDir: output, emptyOutDir: true } });
  server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    try {
      const path = join(output, pathname === "/" ? "index.html" : pathname);
      response.setHeader("Content-Type", types[extname(path)] ?? "application/octet-stream");
      response.end(await readFile(path));
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : process.platform === "win32" ? { channel: "msedge" } : {});
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.sidebarTest?.ready);
  await page.waitForTimeout(400);

  async function bottomDistance() {
    return page.evaluate(() => {
      const scroll = document.querySelector(".conversation-view-scroll");
      return scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
    });
  }

  async function checkHeight() {
    const heights = await page.evaluate(() => {
      const scroll = document.querySelector(".conversation-view-scroll");
      const before = scroll.scrollHeight;
      const style = document.createElement("style");
      style.textContent = ".conversation-view-entry { content-visibility: visible !important; }";
      document.head.append(style);
      const after = scroll.scrollHeight;
      style.remove();
      return { before, after };
    });
    assert.ok(Math.abs(heights.before - heights.after) <= 2, `message heights ${JSON.stringify(heights)}`);
  }

  await checkHeight();
  assert.ok(Math.abs(await bottomDistance()) <= 2, "initial messages end at the bottom");
  assert.equal(await page.locator(".conversation-view-user-entry").count(), 40, "only user messages are rendered");
  assert.equal(await page.locator(".conversation-view-assistant-entry").count(), 40, "only final replies are rendered");
  assert.equal(await page.locator(".conversation-view-run-entry").count(), 0);
  assert.equal(await page.locator(".conversation-view-process-toggle, .conversation-view-process, .conversation-view-fork-button").count(), 0, "no process or fork controls");
  const initialFeed = await page.locator(".conversation-view-items").evaluate((node) => node.textContent ?? "");
  assert.ok(initialFeed.includes("检查消息 0") && initialFeed.includes("检查 0"), "final reply is visible");
  assert.equal(await page.locator(".conversation-view-markdown h2").first().textContent(), "检查 0", "final reply renders markdown");
  for (const hiddenText of ["思考内容-不应显示", "工具输出-不应显示", "中间输出-不应显示"]) {
    assert.ok(!initialFeed.includes(hiddenText), `${hiddenText} stays hidden`);
  }
  console.log("PASS default conversation feed hides process and keeps user plus final replies");

  assert.equal(await page.locator(".bot-list-count").innerText(), "3");
  assert.deepEqual(
    await page.locator(".bot-list-group-name").allInnerTexts(),
    ["审校", "实现"],
    "bot groups are ordered by recent activity",
  );
  assert.deepEqual(
    await page.locator(".bot-list-item-name").allInnerTexts(),
    ["侧栏检查", "实现 Bot", "修复 Bot"],
    "bots are ordered by recent activity inside groups",
  );
  assert.deepEqual(
    await page.locator(".bot-list-status-label").allInnerTexts(),
    ["空闲", "工作中", "需处理"],
    "bot statuses map from session state",
  );
  assert.equal(await page.locator(".bot-list-item.active .bot-list-item-name").innerText(), "侧栏检查");
  assert.equal(await page.locator(".bot-list-item.active").getAttribute("aria-current"), "true");
  assert.equal(await page.locator(".top-navigation-bot-name").innerText(), "侧栏检查");
  assert.equal(await page.locator(".top-navigation-bot-role").innerText(), "审校");
  assert.equal(await page.locator(".top-navigation-bot-state-label").innerText(), "空闲");
  console.log("PASS bot list cards, grouping, statuses and top navigation identity");

  for (const action of ["close", "open"]) {
    await page.evaluate(() => window.sidebarTest.toggle());
    const immediate = await page.locator(".workspace").evaluate((node) => node.getBoundingClientRect().width);
    await page.waitForTimeout(350);
    const settled = await page.locator(".workspace").evaluate((node) => node.getBoundingClientRect().width);
    assert.equal(immediate, settled, `left ${action} keeps workspace width stable during animation`);
    assert.ok(Math.abs(await bottomDistance()) <= 2, `left ${action} preserves the bottom`);
    const panel = page.locator(".sidebar");
    assert.equal(await panel.evaluate((node) => node.inert), action === "close", "bot list hides keyboard controls when collapsed");
    assert.equal(await panel.getAttribute("aria-hidden"), action === "close" ? "true" : "false");
    await checkHeight();
  }
  console.log("PASS bot list collapse animation and measured message heights");

  await page.evaluate(() => {
    const scroll = document.querySelector(".conversation-view-scroll");
    const row = document.querySelector(".conversation-view-items").children[30];
    scroll.scrollTop += row.getBoundingClientRect().top - scroll.getBoundingClientRect().top + 20;
  });
  await page.waitForTimeout(100);
  const anchorOffset = () => page.evaluate(() => document.querySelector(".conversation-view-items").children[30].getBoundingClientRect().top - document.querySelector(".conversation-view-scroll").getBoundingClientRect().top);
  const anchor = await anchorOffset();
  for (let index = 0; index < 4; index++) {
    await page.evaluate(() => window.sidebarTest.toggle());
    await page.waitForTimeout(350);
    assert.ok(Math.abs(await anchorOffset() - anchor) <= 2, "keeps the visible message in place while toggling the bot list");
  }
  const savedTop = await page.locator(".conversation-view-scroll").evaluate((node) => node.scrollTop);
  await page.evaluate(() => window.sidebarTest.select("working"));
  await page.evaluate(() => window.sidebarTest.select("test"));
  await page.waitForTimeout(100);
  assert.ok(Math.abs(await page.locator(".conversation-view-scroll").evaluate((node) => node.scrollTop) - savedTop) <= 2, "switching bots restores reading position");
  console.log("PASS reading position and session switching");

  await page.evaluate(() => {
    for (let index = 0; index < 10; index++) window.sidebarTest.toggle();
  });
  await page.waitForTimeout(350);
  assert.equal(await page.locator(".sidebar").evaluate((node) => node.inert), false);

  const handle = await page.locator(".bot-list-resize-handle").boundingBox();
  const sidebarBounds = await page.locator(".sidebar").boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 80);
  await page.mouse.down();
  await page.mouse.move(sidebarBounds.x + 318, handle.y + 80, { steps: 5 });
  await page.mouse.up();
  assert.equal(Math.round((await page.locator(".sidebar").boundingBox()).width), 318);
  const resizedHandle = await page.locator(".bot-list-resize-handle").boundingBox();
  const resizedBounds = await page.locator(".sidebar").boundingBox();
  await page.mouse.move(resizedHandle.x + resizedHandle.width / 2, resizedHandle.y + 80);
  await page.mouse.down();
  await page.mouse.move(resizedBounds.x + 60, resizedHandle.y + 80, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(350);
  assert.equal((await page.locator(".sidebar").boundingBox()).width, 0, "dragging narrow collapses the bot list");
  assert.equal(await page.locator(".sidebar").evaluate((node) => node.inert), true);
  await page.evaluate(() => window.sidebarTest.toggle());
  await page.waitForTimeout(350);
  assert.equal((await page.locator(".sidebar").boundingBox()).width, resizedBounds.width, "reopening restores the saved width");
  await checkHeight();
  console.log("PASS drag width and drag-collapse restore");

  await page.evaluate(() => window.sidebarTest.toggle());
  await page.waitForTimeout(350);
  const collapsedLayout = await page.evaluate(() => {
    document.body.scrollLeft = 0;
    document.querySelector(".bot-list-item.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return {
      scrollLeft: document.body.scrollLeft,
      documentScrollLeft: document.documentElement.scrollLeft,
      windowScrollX: window.scrollX,
      scrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
      shellX: document.querySelector(".app-shell").getBoundingClientRect().x,
    };
  });
  assert.equal(collapsedLayout.scrollWidth, collapsedLayout.innerWidth, "collapsed list does not widen the page");
  assert.equal(collapsedLayout.scrollLeft, 0, "collapsed list stays put when its hidden item is revealed");
  assert.equal(collapsedLayout.documentScrollLeft, 0, "hidden item reveal does not scroll the document");
  assert.equal(collapsedLayout.windowScrollX, 0, "hidden item reveal does not shift the window");
  assert.equal(collapsedLayout.shellX, 0, "collapsed list does not shift the app shell");
  await page.evaluate(() => window.sidebarTest.toggle());
  await page.waitForTimeout(350);
  console.log("PASS collapsed bot list stays inside the page");

  const reviewGroup = page.locator(".bot-list-group").filter({ hasText: "审校" }).first();
  await reviewGroup.locator(".bot-list-group-toggle").click();
  await page.waitForTimeout(320);
  assert.equal(await reviewGroup.locator(".bot-list-group-toggle").getAttribute("aria-expanded"), "false");
  const collapsedDrawer = await reviewGroup.locator(".bot-list-group-drawer").evaluate((node) => ({
    inert: node.inert,
    ariaHidden: node.getAttribute("aria-hidden"),
    visibility: getComputedStyle(node).visibility,
    opacity: getComputedStyle(node).opacity,
    rows: getComputedStyle(node).gridTemplateRows,
  }));
  assert.equal(collapsedDrawer.inert, true, "collapsed group hides keyboard controls");
  assert.equal(collapsedDrawer.ariaHidden, "true");
  assert.equal(collapsedDrawer.visibility, "hidden");
  assert.equal(collapsedDrawer.opacity, "0");
  assert.ok(collapsedDrawer.rows === "0fr" || collapsedDrawer.rows.startsWith("0px"), `collapsed drawer rows ${collapsedDrawer.rows}`);
  assert.ok((await page.evaluate(() => localStorage.getItem("pi-studio.bot-list-groups-collapsed") ?? "")).includes("审校"));
  await reviewGroup.locator(".bot-list-group-toggle").click();
  await page.waitForTimeout(320);
  assert.equal(await reviewGroup.locator(".bot-list-group-toggle").getAttribute("aria-expanded"), "true");
  assert.equal(await reviewGroup.locator(".bot-list-group-drawer").evaluate((node) => node.inert), false);
  assert.equal(await reviewGroup.locator(".bot-list-group-drawer").evaluate((node) => getComputedStyle(node).visibility), "visible");

  const implementationGroup = page.locator(".bot-list-group").filter({ hasText: "实现" }).first();
  await implementationGroup.locator(".bot-list-group-toggle").click();
  await page.waitForTimeout(320);
  assert.equal(await implementationGroup.locator(".bot-list-group-toggle").getAttribute("aria-expanded"), "false");
  const search = page.locator(".bot-list-search-input");
  await search.fill("实现");
  await page.waitForTimeout(120);
  assert.equal(await page.locator(".bot-list-group").count(), 1);
  assert.equal(await implementationGroup.locator(".bot-list-group-toggle").getAttribute("aria-expanded"), "true", "search expands matching groups");
  assert.equal(await page.locator(".bot-list-item").count(), 2);
  await search.fill("修复");
  await page.waitForTimeout(120);
  assert.equal(await page.locator(".bot-list-group").count(), 1);
  assert.equal(await page.locator(".bot-list-item").count(), 1);
  assert.equal(await page.locator(".bot-list-item-name").innerText(), "修复 Bot");
  await search.fill("完全不存在");
  await page.waitForTimeout(120);
  assert.equal(await page.locator(".bot-list-empty").isVisible(), true);
  assert.equal(await page.locator(".bot-list-empty").innerText(), "没有匹配的 Bot。换个名称或角色试试。");
  assert.equal(await page.locator(".bot-list-item").count(), 0);
  await search.fill("");
  await page.waitForTimeout(120);
  assert.equal(await page.locator(".bot-list-group").count(), 2);
  assert.equal(await page.locator(".bot-list-item").count(), 3);
  assert.equal(await implementationGroup.locator(".bot-list-group-toggle").getAttribute("aria-expanded"), "false", "clearing search restores collapsed group state");
  await implementationGroup.locator(".bot-list-group-toggle").click();
  await page.waitForTimeout(320);
  await page.locator(".bot-list-new").click();
  assert.equal(await page.evaluate(() => window.sidebarTest.createClicks), 1, "new bot button invokes creation");
  console.log("PASS group collapse, search filtering and new bot entry");

  await page.locator(".bot-list-item").filter({ hasText: "实现 Bot" }).click();
  await page.waitForTimeout(120);
  assert.equal(await page.locator(".top-navigation-bot-name").innerText(), "实现 Bot");
  assert.equal(await page.locator(".top-navigation-bot-state-label").innerText(), "工作中");
  assert.equal(await page.locator(".conversation-view-waiting").innerText(), "实现 Bot正在处理…");
  assert.equal(await page.locator(".conversation-view-user-entry").count(), 1);
  assert.equal(await page.locator(".conversation-view-assistant-entry").count(), 1, "only the running status row is shown");
  const workingFeed = await page.locator(".conversation-view-items").evaluate((node) => node.textContent ?? "");
  assert.ok(workingFeed.includes("开始实现"));
  assert.ok(!workingFeed.includes("运行中的思考-不应显示") && !workingFeed.includes("运行中的中间输出-不应显示"));

  await page.locator(".bot-list-item").filter({ hasText: "修复 Bot" }).click();
  await page.waitForTimeout(120);
  assert.equal(await page.locator(".top-navigation-bot-name").innerText(), "修复 Bot");
  assert.equal(await page.locator(".top-navigation-bot-state-label").innerText(), "需处理");
  assert.equal(await page.locator(".conversation-view-recovery").isVisible(), true);
  assert.ok((await page.locator(".conversation-view").innerText()).includes("命令失败"));

  await page.locator(".bot-list-item").filter({ hasText: "侧栏检查" }).click();
  await page.waitForTimeout(120);
  assert.equal(await page.locator(".top-navigation-bot-name").innerText(), "侧栏检查");
  assert.equal(await page.locator(".conversation-view-user-entry").count(), 40);
  console.log("PASS selecting bots swaps conversation, running status and error recovery");

  await page.locator(".conversation-view-scroll").evaluate((node) => { node.scrollTop = 0; });
  await page.waitForTimeout(120);
  await page.locator(".conversation-view-bottom-button").click();
  await page.waitForFunction(() => {
    const scroll = document.querySelector(".conversation-view-scroll");
    return Math.abs(scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop) <= 2;
  });
  await page.evaluate(() => window.sidebarTest.appendRound());
  await page.waitForTimeout(120);
  assert.ok((await page.locator(".conversation-view-items").evaluate((node) => node.textContent ?? "")).includes("新增内容 40"));
  assert.ok(Math.abs(await bottomDistance()) <= 2);
  assert.equal(await page.locator(".conversation-view-user-entry").count(), 41);
  await checkHeight();
  await page.locator(".conversation-view-scroll").evaluate((node) => { node.scrollTop = 0; });
  await page.waitForTimeout(100);
  const found = await page.evaluate(() => window.find("检查 30", false, false, true));
  assert.equal(found, true, "browser find reaches offscreen messages");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const duration = await page.locator(".sidebar-content").evaluate((node) => parseFloat(getComputedStyle(node).transitionDuration));
  assert.ok(duration <= 0.00001, "sidebar respects reduced motion");
  assert.deepEqual(errors, []);
  console.log("PASS message updates, browser find and reduced motion");
  passed = true;
} finally {
  await browser?.close();
  if (server) await new Promise((done) => server.close(done));
  if (passed) await rm(output, { recursive: true, force: true });
  else console.error(`Browser test files remain at ${output}`);
}
