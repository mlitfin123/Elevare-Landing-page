// Run against a localized production build. Stub embeds so this suite never streams video.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { stageLabLandingMessages } from "../../lib/stagelab-landing.ts";
import { stageLabStartMessages } from "../../lib/stagelab-start.ts";
import { selectStageLabTrailer, stageLabWatchUrl, STAGELAB_WALKTHROUGH } from "../../lib/stagelab-landing-media.ts";
import { productConfig } from "../../lib/site.ts";

const { chromium } = createRequire(process.env.PLAYWRIGHT_PACKAGE_JSON ?? import.meta.url)("playwright");
const origin = process.env.STAGELAB_TEST_ORIGIN ?? "http://127.0.0.1:3100";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
const sizes = [[1440, 900], [390, 844], [320, 568], [720, 960], [721, 960], [640, 360]];

async function checkPage(prefix, locale, start, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
  page.on("pageerror", error => errors.push(error.message));
  const path = prefix + (start ? "/stagelab/start/" : "/stagelab/");
  const { demo, hero } = stageLabLandingMessages[locale];
  const copy = stageLabStartMessages[locale];
  const trailer = selectStageLabTrailer(width <= 720 && width <= height);
  const requests = [];
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (/youtube|googlevideo|ytimg/.test(url.hostname)) requests.push(url.href);
    if (url.hostname === "www.youtube-nocookie.com") return route.fulfill({ contentType: "text/html", body: "" });
    return route.abort();
  });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem("elevare_analytics_consent_v1", "declined");
    window.events = [];
    window.gtag = (type, name, data) => { if (type === "event") window.events.push({ name, data }); };
  });
  const response = await page.goto(origin + path + "?utm_source=instagram&utm_content=video");
  assert.equal(response.status(), 200);
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), "https://www.elevarefit.com" + path);
  assert.equal(await page.locator("html").getAttribute("lang"), locale);
  const player = page.locator(".stagelab-video");
  const play = player.getByRole("button", { name: demo.playLabel });
  const watch = player.getByRole("link", { name: demo.watchOnYouTube });
  const iframe = player.locator("iframe");
  const stores = page.locator(start ? ".stagelab-start-store" : ".stagelab-product-page .button-store");
  const links = productConfig.StageLab.storeLinks.map(link => link.href);
  assert.deepEqual(await stores.evaluateAll(nodes => nodes.map(n => n.href)), [...links, ...links]);
  assert.ok((await stores.nth(1).boundingBox()).y < (await player.boundingBox()).y);
  if (start) {
    assert.equal(await player.locator(".stagelab-video-actions button").count(), 0);
    assert.equal(await page.locator(".stagelab-start-video-note").innerText(), copy.videoNote);
  } else {
    await page.getByRole("link", { name: hero.demoLink, exact: true }).click();
    await page.waitForURL(url => url.hash === "#stagelab-demo");
  }
  await play.scrollIntoViewIfNeeded();
  const poster = await play.locator("img").evaluate(async img => { await img.decode(); return img.currentSrc; });
  assert.equal(poster, origin + trailer.poster);
  assert.equal(await watch.getAttribute("href"), stageLabWatchUrl(trailer));
  assert.deepEqual(requests, []);
  assert.equal(await iframe.count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const frame = player.locator(".stagelab-video-frame");
  const box = await frame.boundingBox();
  const tall = trailer !== selectStageLabTrailer(false);
  assert.ok(box.width >= 200 && box.height >= 200 && box.width <= 960);
  assert.ok(Math.abs(box.height - Math.max(200, box.width * (tall ? 16 / 9 : 9 / 16))) < 1);
  if (tall) assert.ok(box.height <= height * 0.75 + 1);
  await play.press("Enter");
  await iframe.waitFor();
  const first = await iframe.elementHandle();
  const embed = video => `https://www.youtube-nocookie.com/embed/${video.youtubeId}?autoplay=1&playsinline=1`;
  assert.equal(await iframe.getAttribute("src"), embed(trailer));
  assert.equal(await iframe.getAttribute("title"), demo.iframeTitle);
  assert.equal((await iframe.boundingBox()).height, box.height);
  const checkVisible = () => page.waitForFunction(() => {
    const bounds = document.querySelector(".stagelab-video-frame").getBoundingClientRect();
    const header = document.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0;
    return bounds.top >= header - 1 && bounds.bottom <= innerHeight + 1;
  }, undefined, { timeout: 2500 });
  await checkVisible();
  await page.setViewportSize({ width: height, height: width });
  await checkVisible();
  assert.ok(await first.evaluate(el => el.isConnected));
  assert.equal(await iframe.getAttribute("src"), embed(trailer));
  assert.equal(await watch.getAttribute("href"), stageLabWatchUrl(trailer));
  await page.setViewportSize({ width, height });
  await checkVisible();
  if (!start) {
    await player.getByRole("button", { name: demo.walkthrough.label }).click();
    assert.equal(await iframe.getAttribute("src"), embed(STAGELAB_WALKTHROUGH));
    assert.equal(await iframe.getAttribute("title"), demo.walkthrough.title);
    assert.equal(await watch.getAttribute("href"), stageLabWatchUrl(STAGELAB_WALKTHROUGH));
    assert.equal(await first.evaluate(el => el.isConnected), false);
    await checkVisible();
    const wide = await iframe.boundingBox();
    assert.ok(Math.abs(wide.height - Math.max(200, wide.width * 9 / 16)) < 1);
    const back = player.getByRole("button", { name: demo.walkthrough.back });
    assert.ok(await back.evaluate(el => el === document.activeElement && el.getBoundingClientRect().top < innerHeight));
    await back.press("Enter");
    assert.equal(await iframe.count(), 0);
    assert.ok(await play.evaluate(el => el === document.activeElement));
    assert.equal(await watch.getAttribute("href"), stageLabWatchUrl(trailer));
  }
  const events = await page.evaluate(() => window.events.filter(e => e.name.includes("video_play")));
  const expected = start ? [trailer] : [trailer, STAGELAB_WALKTHROUGH];
  assert.deepEqual(events.map(e => e.data.video_id), expected.map(v => v.youtubeId));
  for (const event of events) {
    assert.equal(event.name, start ? "stagelab_start_video_play_clicked" : "stagelab_demo_video_play");
    assert.equal(event.data.locale, locale);
    assert.equal(event.data.utm_source, "instagram");
  }
  console.log("PASS", path, width, height);
  await page.close();
}

try {
  for (const [prefix, locale] of [["", "en"], ["/es", "es-419"], ["/pt-br", "pt-BR"]]) {
    for (const start of [false, true]) {
      for (const [width, height] of sizes) await checkPage(prefix, locale, start, width, height);
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
