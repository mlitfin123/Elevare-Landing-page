// Local synthetic-only audit. Never use a production origin or real credentials.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const base = process.env.POSING_TEST_ORIGIN || 'http://127.0.0.1:3100';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Local origin required');
const video = fs.readFileSync(process.env.AUDIT_VIDEO || '/tmp/elevare-synthetic.webm');
const photo = fs.readFileSync(process.env.AUDIT_PHOTO || '/tmp/elevare-synthetic.jpg');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const cases = [];
async function run(locale, product, scenario = 'success') {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => localStorage.setItem('elevare_analytics_consent_v1', 'declined'));
  const page = await context.newPage(); page.setDefaultTimeout(15000); console.log('Start', locale, product, scenario);
  const uploads = []; let manifest, starts = 0, photos = 0;
  const result = JSON.parse(fs.readFileSync('tests/fixtures/posing/current.json', 'utf8'));
  const state = { product, division: "Men's Physique", generationLocale: locale, paymentStatus: 'paid', expiresAt: new Date(Date.now() + 3600000).toISOString(), physique: { status: 'paid', canAnalyze: true, result: null }, posing: { status: 'paid', canUpload: true, canResume: false, retryCount: 0, result: null, errorCode: null } };
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.pathname === '/api/stage-analysis/status/') return route.fulfill({ json: { state } });
    if (url.pathname === '/api/quick-analysis/status/') return route.fulfill({ json: { state: { analysisStatus: 'paid', canAnalyze: true, retryCount: 0, maxRetries: 4, analysisMode: 'competition_prep', division: "Men's Physique", generationLocale: locale, paymentStatus: 'paid' } } });
    if (url.pathname === '/api/stage-analysis/posing/initialize/') {
      manifest = req.postDataJSON();
      assert.equal(manifest.video.file_name, 'synthetic.webm');
      assert.equal(manifest.video.size_bytes, video.length);
      assert.equal(manifest.frames.length, 4);
      assert.ok(manifest.frames.every(f => f.mime_type === 'image/jpeg' && f.width <= 1280 && f.height <= 1280));
      assert.ok(!req.postDataBuffer().includes(video));
      if (scenario === 'metadata-only-abandon') { await page.close(); return; }
      return route.fulfill({ json: { uploads: manifest.frames.map(f => ({ kind: 'frame', frame_index: f.index, method: 'PUT', url: `https://upload.invalid/frame/${f.index}`, headers: {}, max_bytes: 5000000 })) } });
    }
    if (url.hostname === 'upload.invalid') {
      const bytes = req.postDataBuffer();
      assert.equal(req.method(), 'PUT');
      assert.match(req.headers()['content-type'], /image\/jpeg/);
      assert.equal(bytes[0], 0xff); assert.equal(bytes[1], 0xd8);
      assert.ok(!bytes.equals(video));
      uploads.push({ bytes: bytes.length, contentType: req.headers()['content-type'] });
      if (scenario === 'failure' && uploads.length === 2) return route.fulfill({ status: 500, body: '' });
      if (scenario === 'abandon' && uploads.length === 2) { await page.close(); return; }
      return route.fulfill({ status: 200, body: '' });
    }
    if (url.pathname === '/api/stage-analysis/posing/start/') {
      starts++; state.posing = { ...state.posing, status: 'completed', canUpload: false, result };
      return route.fulfill({ json: { state } });
    }
    if (url.pathname === '/api/quick-analysis/analyze/') {
      photos++;
      assert.match(req.headers()['content-type'], /multipart\/form-data/);
      const bytes = req.postDataBuffer();
      for (const view of ['front', 'side', 'back']) assert.ok(bytes.includes(Buffer.from(`name="photo_${view}"`)));
      assert.ok(!bytes.includes(video));
      return route.fulfill({ status: 502, json: { code: 'OPENAI_TEMPORARY_ERROR' } });
    }
    if (url.origin !== base) return route.abort();
    return route.continue();
  });
  const prefix = locale === 'en' ? '' : locale === 'es-419' ? '/es' : '/pt-br';
  const route = product === 'posing_analysis' ? 'posing-analysis' : 'complete-stage-analysis';
  await page.goto(`${base}${prefix}/stagelab/${route}/`, { waitUntil: 'domcontentloaded' });
  const checkout = page.locator('form.quick-analysis-form');
  await checkout.waitFor();
  const disclosure = checkout.locator('p').filter({ hasText: 'OpenAI' });
  assert.match(await disclosure.innerText(), /72/);
  assert.equal(await disclosure.locator('a').getAttribute('href'), `${prefix}/privacy-policy/`);
  await page.goto(`${base}${prefix}/stagelab/${route}/result/`, { waitUntil: 'domcontentloaded' });
  const form = page.locator('.posing-analysis-upload-layout form');
  await form.locator('input[type=file]').last().setInputFiles({ name: 'synthetic.webm', mimeType: 'video/webm', buffer: video });
  await form.locator('input[type=checkbox]').check();
  if (scenario === 'abandon' || scenario === 'metadata-only-abandon') {
    await Promise.all([page.waitForEvent('close'), form.locator('button[type=submit]').click()]);
    assert.equal(starts, 0); assert.equal(uploads.length, scenario === 'metadata-only-abandon' ? 0 : 2);
    assert.ok(manifest?.video.file_name);
    cases.push({ locale, product, scenario, frameUploads: uploads.length, starts, photoRequests: photos, metadataSent: true, note: scenario === 'metadata-only-abandon' ? 'Metadata sent, browser closed before frame PUTs; backend metadata deletion unverified' : 'Closed after one successful mock PUT; backend deletion unverified' });
    await context.close(); return;
  }
  await form.locator('button[type=submit]').click();
  if (scenario === 'success') {
    await page.locator('.posing-analysis-report').waitFor({ timeout: 60000 });
    assert.equal(starts, 1); assert.equal(uploads.length, 4);
  } else {
    await form.locator('[role=alert]').waitFor({ timeout: 60000 });
    assert.equal(starts, 0);
    assert.equal(uploads.length, scenario === 'failure' ? 2 : 1);
  }
  if (product === 'complete_stage_analysis' && scenario === 'success') {
    for (const view of ['front', 'side', 'back']) await page.locator(`#quick-analysis-photo-${view}`).setInputFiles({ name: `${view}.jpg`, mimeType: 'image/jpeg', buffer: photo });
    await page.locator('#quick-analysis-upload-consent').check();
    await Promise.all([page.waitForResponse(r => new URL(r.url()).pathname === '/api/quick-analysis/analyze/'), page.locator('form').filter({ has: page.locator('#quick-analysis-upload-consent') }).locator('button[type=submit]').click()]);
    assert.equal(photos, 1);
  }
  console.log('Passed', locale, product, scenario);
  cases.push({ locale, product, scenario, frameUploads: uploads.length, starts, photoRequests: photos });
  await context.close();
}
try {
  for (const locale of ['en', 'es-419', 'pt-BR']) for (const product of ['posing_analysis', 'complete_stage_analysis']) await run(locale, product);
  await run('en', 'posing_analysis', 'failure');
  await run('en', 'complete_stage_analysis', 'abandon');
  await run('en', 'posing_analysis', 'metadata-only-abandon');
  const out = process.env.AUDIT_OUTPUT || '/tmp/elevare-web-report-privacy.json';
  fs.writeFileSync(out, JSON.stringify({ syntheticOnly: true, backendCleanupVerified: false, cases }, null, 2) + '\n');
  console.log(JSON.stringify({ passed: cases.length, output: out }));
} finally { await browser.close(); }
