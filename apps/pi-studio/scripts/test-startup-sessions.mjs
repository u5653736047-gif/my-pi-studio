import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { build } from "vite";

const output = await mkdtemp(join(tmpdir(), "pi-startup-test-"));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
let browser;
let server;
let passed = false;

function sessionTitles(page) {
  return page.locator(".bot-list-item .bot-list-item-name").allInnerTexts();
}

function eventCalls(page) {
  return page.evaluate(() => [...window.startupTest.eventCalls]);
}

try {
  await build({ root: resolve("frontend/tests-startup"), logLevel: "error", build: { outDir: output, emptyOutDir: true } });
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
  const baseUrl = `http://127.0.0.1:${server.address().port}/`;
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : process.platform === "win32" ? { channel: "msedge" } : {});
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto(baseUrl);
  await page.waitForFunction(() => window.startupTest?.ready);
  await page.waitForFunction(() => document.querySelectorAll(".bot-list-item").length === 7);
  await page.waitForFunction(() => document.querySelector(".conversation-view")?.textContent?.includes("answer-s-recent1"));
  await page.waitForTimeout(150);

  assert.equal(await page.locator(".bot-list-count").innerText(), "7");
  assert.deepEqual(await page.locator(".bot-list-group-name").allInnerTexts(), ["默认工具"], "bots are grouped by role");
  assert.equal(await page.locator(".top-navigation-bot-name").innerText(), "recent 1h");
  assert.equal(await page.locator(".top-navigation-bot-role").innerText(), "默认工具");
  assert.equal(await page.locator(".conversation-view-process-toggle, .right-sidebar, .session-list").count(), 0, "new bot UI removes process and panel entries");
  assert.deepEqual(
    await sessionTitles(page),
    ["recent 1h", "recent 2h", "recent 3h", "recent 4h", "recent 5h", "recent 6h", "old 30h"],
    "sidebar lists every session in updated order",
  );
  const startupCalls = await eventCalls(page);
  assert.deepEqual(
    [...new Set(startupCalls)].sort(),
    ["s-recent1", "s-recent2", "s-recent3", "s-recent4", "s-recent5"],
    "startup preloads only the newest five sessions from the last 24 hours",
  );
  assert.equal(startupCalls.length, 5, "startup does not fetch inactive session content");
  const initialText = await page.locator(".conversation-view").innerText();
  assert.ok(initialText.includes("prompt-s-recent1") && initialText.includes("answer-s-recent1"));
  assert.ok(!initialText.includes("thinking") && !initialText.includes("工具"), "only final reply is rendered");
  assert.ok(!initialText.includes("answer-s-old30"), "inactive session content is not rendered before selection");
  console.log("PASS startup lists all sessions and preloads only active content");

  await page.locator(".bot-list-item").filter({ hasText: "old 30h" }).click();
  await page.waitForFunction(() => document.querySelector(".conversation-view")?.textContent?.includes("answer-s-old30"));
  const afterOldClick = await eventCalls(page);
  assert.equal(afterOldClick.filter((id) => id === "s-old30").length, 1, "inactive session loads once when clicked");
  assert.equal(afterOldClick.filter((id) => id === "s-recent6").length, 0, "other inactive sessions stay unloaded");
  assert.ok(await page.locator(".conversation-view").innerText().then((text) => text.includes("prompt-s-old30")));

  await page.locator(".bot-list-item").filter({ hasText: "recent 6h" }).click();
  await page.waitForFunction(() => document.querySelector(".conversation-view")?.textContent?.includes("answer-s-recent6"));
  const afterRecent6Click = await eventCalls(page);
  assert.equal(afterRecent6Click.filter((id) => id === "s-recent6").length, 1, "sixth recent session loads when clicked");

  await page.locator(".bot-list-item").filter({ hasText: "recent 2h" }).click();
  await page.waitForFunction(() => document.querySelector(".conversation-view")?.textContent?.includes("answer-s-recent2"));
  const afterActiveClick = await eventCalls(page);
  assert.equal(afterActiveClick.filter((id) => id === "s-recent2").length, 1, "preloaded active session renders without refetching");
  assert.equal(afterActiveClick.length, 7, "only selected inactive sessions were fetched");
  console.log("PASS inactive sessions load and render on click");

  const oldPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  oldPage.on("pageerror", (error) => errors.push(String(error)));
  await oldPage.goto(`${baseUrl}?mode=old`);
  await oldPage.waitForFunction(() => window.startupTest?.ready);
  await oldPage.waitForFunction(() => document.querySelectorAll(".bot-list-item").length === 2);
  await oldPage.waitForTimeout(150);
  assert.deepEqual(await sessionTitles(oldPage), ["old 30h", "old 40h"], "old sessions still appear in the sidebar");
  assert.deepEqual(await eventCalls(oldPage), [], "no content is fetched when every session is inactive");
  const oldInitialText = await oldPage.locator(".conversation-view").innerText();
  assert.ok(!oldInitialText.includes("answer-s-old30"), "inactive content is not rendered at startup");
  await oldPage.locator(".bot-list-item").filter({ hasText: "old 30h" }).click();
  await oldPage.waitForFunction(() => document.querySelector(".conversation-view")?.textContent?.includes("answer-s-old30"));
  assert.deepEqual(await eventCalls(oldPage), ["s-old30"], "clicking an old session starts loading its content");
  console.log("PASS startup with no active sessions keeps the full list and loads on demand");

  assert.deepEqual(errors, []);
  passed = true;
} finally {
  await browser?.close();
  if (server) await new Promise((done) => server.close(done));
  if (passed) await rm(output, { recursive: true, force: true });
  else console.error(`Browser test files remain at ${output}`);
}
