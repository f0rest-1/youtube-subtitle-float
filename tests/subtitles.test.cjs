const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const extension = join(__dirname, "..", "extension");
const manifest = JSON.parse(readFileSync(join(extension, "manifest.json"), "utf8"));
const context = vm.createContext({});
vm.runInContext(readFileSync(join(extension, "captions.js"), "utf8"), context);
const { parse, at, fromOverlay, fromTextTrack } = context.floatingSubtitles;

test("the extension loads on Bilibili video pages", () => {
  const patterns = manifest.content_scripts
    .filter((entry) => entry.js.includes("controller.js"))
    .flatMap((entry) => entry.matches);
  assert.ok(patterns.some((pattern) => pattern.startsWith("https://www.bilibili.com/")));
  assert.ok(patterns.some((pattern) => pattern.startsWith("https://www.youtube.com/")));
});

test("Bilibili cues use seconds and clear between lines", () => {
  const cues = parse(JSON.stringify({
    body: [
      { from: 1.25, to: 2, content: "第一句" },
      { from: 3, to: 4.5, content: "第二句" },
      { from: 5, to: 4, content: "字幕时间异常" },
    ],
  }));
  assert.equal(at(cues, 1.25), "第一句");
  assert.equal(at(cues, 2.5), "");
  assert.equal(at(cues, 3.1), "第二句");
  assert.equal(at(cues, 5.1), "");
});

test("Bilibili separates different parts of the same video", () => {
  const location = new URL("https://www.bilibili.com/video/BV1a2b3c4d5e/?p=2");
  const siteContext = vm.createContext({ location, URLSearchParams });
  vm.runInContext(readFileSync(join(extension, "site.js"), "utf8"), siteContext);
  const { videoId } = siteContext.floatingSubtitleSite;
  assert.equal(videoId(), "BV1a2b3c4d5e:2");
  location.search = "";
  assert.equal(videoId(), "BV1a2b3c4d5e:1");
  location.pathname = "/";
  assert.equal(videoId(), null);
});

test("YouTube JSON3 still uses milliseconds", () => {
  const cues = parse(JSON.stringify({ events: [
    { tStartMs: 1250, dDurationMs: 1000, segs: [{ utf8: "Hello" }] },
  ] }));
  assert.equal(at(cues, 1.3), "Hello");
  assert.equal(at(cues, 2.25), "");
});

test("visible translated cues retain separate Chinese and English lines", () => {
  const line = (innerText, masked = false) => ({
    innerText, lang: "", matches: () => masked, checkVisibility: () => true,
  });
  const source = line("In the summer of 2025.");
  const translation = line("2025 年夏天。");
  const cues = fromOverlay({ querySelectorAll: () => [source, translation] });
  assert.equal(cues.en, "In the summer of 2025.");
  assert.equal(cues.zh, "2025 年夏天。");

  const masked = fromOverlay({ querySelectorAll: () => [source, line("隐藏字幕。", true)] });
  assert.equal(masked.zh, "");
});

test("a bilingual browser subtitle track keeps both languages despite single-language metadata", () => {
  const result = fromTextTrack({ language: "zh-CN", activeCues: [
    { text: "In the summer of 2025.\n2025 年夏天。" },
  ] });
  assert.equal(result.en, "In the summer of 2025.");
  assert.equal(result.zh, "2025 年夏天。");
});
