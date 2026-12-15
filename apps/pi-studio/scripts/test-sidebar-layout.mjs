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
  for (const side of ["left", "right"]) {
    for (const action of ["close", "open"]) {
      await page.evaluate((side) => window.sidebarTest.toggle(side), side);
      const immediate = await page.locator(".workspace").evaluate((node) => node.getBoundingClientRect().width);
      await page.waitForTimeout(350);
      const settled = await page.locator(".workspace").evaluate((node) => node.getBoundingClientRect().width);
      assert.equal(immediate, settled, `${side} ${action} keeps workspace width stable during animation`);
      assert.ok(Math.abs(await bottomDistance()) <= 2, `${side} ${action} preserves the bottom`);
      const panel = page.locator(side === "left" ? ".sidebar" : ".right-sidebar");
      assert.equal(await panel.evaluate((node) => node.inert), action === "close", `${side} hides keyboard controls`);
      await checkHeight();
    }
  }
  console.log("PASS sidebar animation and measured message heights");

  await page.evaluate(() => {
    const scroll = document.querySelector(".conversation-view-scroll");
    const row = document.querySelector(".conversation-view-items").children[30];
    scroll.scrollTop += row.getBoundingClientRect().top - scroll.getBoundingClientRect().top + 20;
  });
  await page.waitForTimeout(100);
  const anchorOffset = () => page.evaluate(() => document.querySelector(".conversation-view-items").children[30].getBoundingClientRect().top - document.querySelector(".conversation-view-scroll").getBoundingClientRect().top);
  const anchor = await anchorOffset();
  for (const side of ["left", "right", "right", "left"]) {
    await page.evaluate((side) => window.sidebarTest.toggle(side), side);
    await page.waitForTimeout(350);
    assert.ok(Math.abs(await anchorOffset() - anchor) <= 2, `${side} keeps the visible message in place`);
  }
  const savedTop = await page.locator(".conversation-view-scroll").evaluate((node) => node.scrollTop);
  await page.evaluate(() => {
    const { conversation, session } = window.sidebarTest;
    conversation.render({ session: { ...session, id: "second" }, entries: [] });
  });
  await page.evaluate(() => {
    const { conversation, session, entries } = window.sidebarTest;
    conversation.render({ session, entries });
  });
  await page.waitForTimeout(100);
  assert.ok(Math.abs(await page.locator(".conversation-view-scroll").evaluate((node) => node.scrollTop) - savedTop) <= 2);
  console.log("PASS reading position and session switching");

  const processToggle = page.locator(".conversation-view-process-toggle").first();
  await processToggle.click();
  await page.waitForTimeout(300);
  assert.equal(await processToggle.getAttribute("aria-expanded"), "true");
  await checkHeight();
  await processToggle.click();
  await page.waitForTimeout(300);
  assert.equal(await processToggle.getAttribute("aria-expanded"), "false");
  await checkHeight();
  console.log("PASS work process expansion");

  for (const side of ["left", "right"]) {
    await page.evaluate((side) => { for (let index = 0; index < 10; index++) window.sidebarTest.toggle(side); }, side);
    await page.waitForTimeout(350);
    assert.equal(await page.locator(side === "left" ? ".sidebar" : ".right-sidebar").evaluate((node) => node.inert), false);
  }
  await page.getByRole("button", { name: "全屏", exact: true }).click();
  await page.waitForTimeout(350);
  const fullscreen = await page.locator(".right-sidebar").boundingBox();
  assert.equal(fullscreen.x, 48);
  assert.equal(fullscreen.width, 1232);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(350);
  assert.equal(await page.locator(".right-sidebar").evaluate((node) => node.classList.contains("fullscreen")), false);
  await page.getByRole("button", { name: "全屏", exact: true }).click();
  await page.waitForTimeout(40);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(30);
  await page.evaluate(() => window.sidebarTest.store.setFullscreen(true));
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".right-sidebar").evaluate((node) => node.classList.contains("fullscreen")), true, "rapid fullscreen reentry remains fullscreen");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(350);
  console.log("PASS rapid toggles and fullscreen");

  for (const [selector, delta] of [[".session-list-resize-handle", 30], [".right-sidebar-resize-handle", -40]]) {
    const handle = await page.locator(selector).boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 80);
    await page.mouse.down();
    const targetX = selector === ".session-list-resize-handle"
      ? (await page.locator(".sidebar").boundingBox()).x + 318
      : handle.x + handle.width / 2 + delta;
    await page.mouse.move(targetX, handle.y + 80, { steps: 5 });
    await page.mouse.up();
  }
  assert.equal(Math.round((await page.locator(".sidebar").boundingBox()).width), 318);
  assert.equal(Math.round((await page.locator(".right-sidebar").boundingBox()).width), 400);
  for (const side of ["left", "right"]) {
    const selector = side === "left" ? ".session-list-resize-handle" : ".right-sidebar-resize-handle";
    const panel = page.locator(side === "left" ? ".sidebar" : ".right-sidebar");
    const handle = await page.locator(selector).boundingBox();
    const bounds = await panel.boundingBox();
    const startX = handle.x + handle.width / 2;
    await page.mouse.move(startX, handle.y + 80);
    await page.mouse.down();
    await page.mouse.move(side === "left" ? bounds.x + 60 : startX + bounds.width - 60, handle.y + 80, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(350);
    assert.equal((await panel.boundingBox()).width, 0, `${side} drag collapses the panel`);
    await page.evaluate((side) => window.sidebarTest.toggle(side), side);
    await page.waitForTimeout(350);
    assert.equal((await panel.boundingBox()).width, bounds.width, `${side} restores the saved width`);
  }
  await checkHeight();
  await page.setViewportSize({ width: 800, height: 900 });
  await page.waitForTimeout(350);
  assert.equal(await page.locator(".right-sidebar").evaluate((node) => node.inert), true, "narrow window hides the right panel");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(350);
  assert.equal(await page.locator(".right-sidebar").evaluate((node) => node.inert), false);
  console.log("PASS drag widths and narrow window");

  await page.evaluate(() => window.sidebarTest.store.toggleView("files"));
  await page.waitForTimeout(350);
  await page.evaluate(() => window.sidebarTest.store.close());
  await page.waitForTimeout(350);
  const collapsedLayout = await page.evaluate(() => {
    document.body.scrollLeft = 0;
    document.querySelector(".right-sidebar-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return {
      scrollLeft: document.body.scrollLeft,
      documentScrollLeft: document.documentElement.scrollLeft,
      windowScrollX: window.scrollX,
      scrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
      shellX: document.querySelector(".app-shell").getBoundingClientRect().x,
    };
  });
  assert.equal(collapsedLayout.scrollWidth, collapsedLayout.innerWidth, "collapsed panel does not widen the page");
  assert.equal(collapsedLayout.scrollLeft, 0, "collapsed panel stays put when its hidden tab is revealed");
  assert.equal(collapsedLayout.documentScrollLeft, 0, "hidden tab reveal does not scroll the document");
  assert.equal(collapsedLayout.windowScrollX, 0, "hidden tab reveal does not shift the window");
  assert.equal(collapsedLayout.shellX, 0, "collapsed panel does not shift the app shell");
  console.log("PASS collapsed panel stays inside the page");
  await page.evaluate(() => window.sidebarTest.toggle("right"));
  await page.waitForTimeout(350);

  await page.evaluate(() => window.sidebarTest.store.openFile("example.ts"));
  await page.locator(".cm-content").waitFor();
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n// unsaved");
  const editorText = await page.locator(".cm-content").innerText();
  assert.ok(editorText.includes("unsaved"));
  await page.evaluate(() => window.sidebarTest.toggle("right"));
  await page.waitForTimeout(350);
  await page.evaluate(() => window.sidebarTest.toggle("right"));
  await page.waitForTimeout(350);
  assert.equal(await page.locator(".cm-content").innerText(), editorText, "closing preserves the editor buffer");
  await page.evaluate(() => window.sidebarTest.store.toggleView("browser"));
  await page.locator("#right-sidebar-browser-address").waitFor({ state: "visible" });
  console.log("PASS file buffer and browser panel");

  await page.locator(".conversation-view-bottom-button").click();
  await page.waitForFunction(() => {
    const scroll = document.querySelector(".conversation-view-scroll");
    return Math.abs(scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop) <= 2;
  });
  await page.evaluate(() => window.sidebarTest.appendText());
  await page.waitForTimeout(100);
  assert.ok((await page.locator(".conversation-view-items").innerText()).includes("新增内容"));
  assert.ok(Math.abs(await bottomDistance()) <= 2);
  await checkHeight();
  await page.locator(".conversation-view-scroll").evaluate((node) => { node.scrollTop = 0; });
  await page.waitForTimeout(100);
  const found = await page.evaluate(() => window.find("检查 30", false, false, true));
  assert.equal(found, true, "browser find reaches offscreen messages");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const selector of [".sidebar-content", ".right-sidebar-content"]) {
    const duration = await page.locator(selector).evaluate((node) => parseFloat(getComputedStyle(node).transitionDuration));
    assert.ok(duration <= 0.00001, `${selector} respects reduced motion`);
  }
  assert.deepEqual(errors, []);
  console.log("PASS message updates, browser find and reduced motion");
  passed = true;
} finally {
  await browser?.close();
  if (server) await new Promise((done) => server.close(done));
  if (passed) await rm(output, { recursive: true, force: true });
  else console.error(`Browser test files remain at ${output}`);
}
