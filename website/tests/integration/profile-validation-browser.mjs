import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { marketplaceText } from '../../lib/i18n/marketplace-content.ts';
import { getProfessionalPublicationMessages } from '../../lib/i18n/professional-publication-messages.ts';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(process.env.PLAYWRIGHT_MODULE_PATH || path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')); }
const base = process.env.PROFILE_TEST_ORIGIN || 'http://127.0.0.1:3107';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'Run only against a local server.');
const engine = process.env.PROFILE_TEST_BROWSER || 'chromium';
const browser = await playwright[engine].launch(engine === 'chromium' ? { channel: 'chrome', headless: true } : { headless: true });
const user = { id: '10000000-0000-4000-8000-000000000001', email: 'fixture@example.invalid', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} };
const token = `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: user.id, exp: 4102444800, role: 'authenticated' })).toString('base64url')}.fixture`;
try {
  for (const locale of ['en', 'es-419', 'pt-BR']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    const writes = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.addInitScript(({ user, token }) => {
      localStorage.setItem('elevare_analytics_consent_v1', 'declined');
      localStorage.setItem('sb-fixture-auth-token', JSON.stringify({ access_token: token, refresh_token: 'fixture', expires_at: 4102444800, expires_in: 3600, token_type: 'bearer', user }));
    }, { user, token });
    await context.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname.startsWith('/rest/v1/')) {
        if (url.pathname.endsWith('/rpc/marketplace_my_notification_preferences') && !Object.keys(request.postDataJSON() ?? {}).length) {
          return route.fulfill({ json: { match_updates: true, match_reminders: false } });
        }
        if (!['GET', 'HEAD'].includes(request.method()) && !url.pathname.endsWith('/rpc/marketplace_category_catalog')) writes.push(url.pathname);
        const data = url.pathname.endsWith('/users') ? [{ id: '20000000-0000-4000-8000-000000000001', auth_id: user.id, role: 'client', first_name: '', last_name: '', is_active: true }] : [];
        return route.fulfill({ json: data });
      }
      if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
      if (url.origin !== base) return route.abort();
      if (url.pathname.startsWith('/api/')) { if (request.method() === 'POST') writes.push(url.pathname); return route.fulfill({ status: 503, json: { error: 'fixture_no_writes' } }); }
      return route.continue();
    });
    const prefix = locale === 'en' ? '' : locale === 'es-419' ? '/es' : '/pt-br';
    const response = await page.goto(`${base}${prefix}/account/professional-profile/`, { waitUntil: 'domcontentloaded' });
    assert.equal(response.status(), 200, 'Enable localized routes on the local fixture server.');
    const editor = page.locator('.professional-profile-builder');
    await editor.waitFor({ timeout: 60000 });
    const submit = editor.locator('.form-actions .button-primary');
    const t = value => marketplaceText(locale, value);
    const copy = getProfessionalPublicationMessages(locale);
    const toggle = heading => editor.locator(`article[aria-labelledby="${heading}"] .professional-section-toggle`);
    const expand = async heading => { if (await toggle(heading).getAttribute('aria-expanded') === 'false') await toggle(heading).click(); };
    const collapse = async heading => { if (await toggle(heading).getAttribute('aria-expanded') === 'true') await toggle(heading).click(); };
    const jump = async message => {
      const button = editor.locator('#profile-validation button').filter({ hasText: t(message) });
      assert.equal(await button.count(), 1, message);
      assert.ok((await button.innerText()).includes(copy.goToField));
      await button.click();
    };
    const focused = async selector => assert.equal(await page.locator(selector).evaluate(element => element === document.activeElement), true, selector);
    await collapse('about-you-heading');
    await submit.click();
    await editor.locator('#profile-validation').waitFor();
    assert.equal(await editor.locator('#profile-validation-heading').innerText(), copy.reviewFields);
    await jump('Add your name.');
    await focused('#profile-field-name input');
    await page.locator('#profile-field-name input').fill('Synthetic unsaved name');
    await submit.click();
    assert.equal(await editor.locator('#profile-validation button').filter({ hasText: t('Add your name.') }).count(), 0);
    await jump('Choose a primary category.');
    assert.equal(await toggle('offer-heading').getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#profile-field-specialties').evaluate(element => element.contains(document.activeElement)), true);
    await jump('Confirm the professional marketplace terms before submitting.');
    await focused('#profile-field-terms input');
    await expand('links-heading');
    await page.locator('#profile-field-website input').fill('invalid-url');
    await collapse('links-heading');
    await submit.click();
    await jump('Enter a complete http:// or https:// URL.');
    await focused('#profile-field-website input');
    await expand('offer-heading');
    const service = editor.locator('#profile-field-services .nested-editor-card').first();
    await service.locator('[id$="-name"] input').fill('Synthetic service');
    await editor.locator('#profile-field-services .professional-compact-card').getByRole('button', { name: t('Edit'), exact: true }).click();
    await service.locator('[id$="-priceFrom"] input').fill('75');
    await service.locator('[id$="-durationMinutes"] input').fill('3');
    await service.getByRole('button', { name: t('Done'), exact: true }).click();
    await collapse('offer-heading');
    await submit.click();
    await jump('Service duration must be at least 5 minutes.');
    await focused('#profile-field-services [id$="-durationMinutes"] input');
    assert.equal(await editor.locator('#profile-field-services [id$="-name"] input').inputValue(), 'Synthetic service');
    await service.locator('[id$="-durationMinutes"] input').fill('45');
    await service.locator('[id$="-priceFrom"] input').fill('');
    await service.locator('[id$="-visibility"] input').uncheck();
    await service.getByRole('button', { name: t('Done'), exact: true }).click();
    await submit.click();
    await jump('Set at least one service to visible.');
    await focused('#profile-field-services [id$="-visibility"] input');
    const hiddenProgress = editor.locator('.profile-completeness-item:not(#profile-validation button)').filter({ hasText: t('Set at least one service to visible.') });
    assert.equal(await hiddenProgress.count(), 1);
    const pricingError = editor.locator('#profile-validation button').filter({ hasText: t('Add a starting price or choose Contact for pricing.') });
    assert.equal(await pricingError.count(), 0);
    await service.locator('[id$="-visibility"] input').check();
    await submit.click();
    await jump('Add a starting price or choose Contact for pricing.');
    await service.locator('[id$="-priceFrom"] input').fill('75.50');
    await service.getByRole('button', { name: t('Done'), exact: true }).click();
    assert.equal(await pricingError.count(), 0);
    assert.equal(await hiddenProgress.count(), 0);
    const savedCard = editor.locator('#profile-field-services .professional-compact-card');
    await savedCard.getByRole('button', { name: t('Edit'), exact: true }).click();
    assert.equal(await service.locator('[id$="-priceFrom"] input').inputValue(), '75.50');
    await service.locator('[id$="-priceFrom"] input').fill('');
    await submit.click();
    await jump('Add a starting price or choose Contact for pricing.');
    await service.getByRole('checkbox', { name: t('Contact for pricing'), exact: true }).check();
    assert.equal(await pricingError.count(), 0);
    const progress = editor.locator('.profile-completeness-item').filter({ hasText: t('Add at least one service') });
    assert.equal(await progress.count(), 0);
    assert.equal(await hiddenProgress.count(), 0);
    await expand('credentials-heading');
    const credential = editor.locator('#profile-field-credentials .nested-editor-card').first();
    await credential.locator('input').nth(0).fill('Synthetic credential');
    await credential.locator('input').nth(1).fill('Synthetic issuer');
    await editor.locator('#profile-field-credentials .professional-compact-card').getByRole('button', { name: t('Edit'), exact: true }).click();
    await credential.locator('[id^="profile-reference-"] input').fill('invalid-reference');
    await credential.getByRole('button', { name: t('Done'), exact: true }).click();
    await collapse('credentials-heading');
    await submit.click();
    await jump('Enter a complete http:// or https:// credential reference URL.');
    await focused('#profile-field-credentials [id^="profile-reference-"] input');
    assert.equal(await page.locator('#profile-field-name input').inputValue(), 'Synthetic unsaved name');
    assert.deepEqual(writes, [], 'Validation navigation must not save or submit anything.');
    assert.deepEqual(errors, []);
    console.log(`${engine} ${locale}: missing-field summary, collapsed sections, input focus, categories, terms, URLs, nested service/credential editors and unsaved data passed.`);
    await context.close();
  }

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await context.addInitScript(({ user, token }) => {
    localStorage.setItem('elevare_analytics_consent_v1', 'declined');
    localStorage.setItem('sb-fixture-auth-token', JSON.stringify({ access_token: token, refresh_token: 'fixture', expires_at: 4102444800, expires_in: 3600, token_type: 'bearer', user }));
  }, { user, token });
  const owner = { id: '20000000-0000-4000-8000-000000000001', auth_id: user.id, role: 'trainer', is_active: true, profile_photo_url: 'https://fixture.supabase.invalid/photo.jpg' };
  const profile = {
    id: '30000000-0000-4000-8000-000000000001',
    updated_at: '2026-12-09T11:00:00Z',
    public_slug: 'synthetic-coach',
    public_display_name: 'Synthetic Coach',
    profile_live: true,
    verification_status: 'verified',
    professional_title: 'Strength coach',
    public_headline: 'Strength coaching for beginners',
    best_fit_summary: 'Adults starting strength training.',
    bio: 'Synthetic biography for testing profile submission.',
    marketplace_goal_tags: ['strength'],
    experience_levels_served: ['beginner'],
    consultation_expectations: 'Discuss goals and training availability.',
    country_code: 'US',
    location_state: 'FL',
    location_city: 'Miami',
    client_acceptance_status: 'accepting',
    typical_availability: ['mornings'],
  };
  const category = { service_category_id: '40000000-0000-4000-8000-000000000001', category_slug: 'strength_conditioning', is_primary: true, primary_specialty: 'strength', secondary_specialties: [], specialty_status: 'complete', options: ['strength'] };
  const service = { id: '50000000-0000-4000-8000-000000000001', name: 'Strength coaching', service_mode: 'online', price_min_cents: 6500, is_active: true };
  const status = { marketplace_status: 'approved', is_publicly_listed: true, public_slug: profile.public_slug };
  const routineVersion = '2026-12-09T11:01:00Z';
  const detailsVersion = '2026-12-09T11:02:00Z';
  let routine;
  let details;
  let submitted;
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/auth/v1/user') return route.fulfill({ json: { ...user, user_metadata: { professional_signup_locale: 'en' } } });
    if (url.pathname.startsWith('/storage/v1/object/profile-photos/') && request.method() === 'POST') return route.fulfill({ json: { Key: url.pathname } });
    if (url.pathname.startsWith('/rest/v1/')) {
      const fixtures = {
        users: [owner], trainer_profiles: [profile], marketplace_trainer_profile_status_v1: [status],
        provider_matching_profiles: [{ delivery_modes: ['online'] }], trainer_service_offerings: [service],
        'rpc/professional_category_snapshot': { revision: 'fixture', services: [category] },
        'rpc/marketplace_current_website_profile_review': null,
        'rpc/marketplace_current_website_profile_details': { country: 'US', region: 'FL', introduction: null, location: null, links: null, photo_url: null },
      };
      return route.fulfill({ json: fixtures[url.pathname.slice('/rest/v1/'.length)] ?? [] });
    }
    if (url.origin !== base) return route.abort();
    if (url.pathname === '/api/professional-publication/' && request.method() === 'POST') {
      const payload = request.postDataJSON();
      if (payload.action === 'routine') {
        routine = payload;
        return route.fulfill({ json: { propagation: 'current', record: { id: profile.id, updated_at: routineVersion } } });
      }
      if (payload.action === 'profile_details') {
        details = payload;
        return route.fulfill({ json: { propagation: 'current', record: { id: profile.id, updated_at: detailsVersion, photo_url: 'https://fixture.supabase.invalid/updated.png' } } });
      }
      submitted = payload;
      return route.fulfill({ json: { propagation: 'current', record: { id: '70000000-0000-4000-8000-000000000001', updated_at: routineVersion } } });
    }
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto(base + '/account/professional-profile/', { waitUntil: 'domcontentloaded' });
  const editor = page.locator('.professional-profile-builder');
  await editor.waitFor();
  assert.equal(await editor.locator('article[aria-labelledby="offer-heading"] .professional-section-toggle').getAttribute('aria-expanded'), 'false');
  await editor.locator('article[aria-labelledby="about-you-heading"] .professional-section-toggle').click();
  await editor.locator('#profile-field-bio textarea').fill('Updated synthetic biography for profile submission.');
  await editor.getByRole('button', { name: 'Save availability and pricing' }).click();
  await editor.getByText('Availability and pricing saved.', { exact: true }).waitFor();
  assert.equal(routine.version, profile.updated_at);
  assert.equal(routine.routine.status, 'accepting');
  assert.equal(routine.routine.services[0].price_min_cents, service.price_min_cents);
  assert.equal(routine.profile, undefined);
  assert.equal(submitted, undefined);

  await editor.locator('#profile-field-introduction textarea').fill('I enjoy helping people feel at home in the gym.');
  await editor.locator('#profile-field-photo input').setInputFiles({
    name: 'profile.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFE8AAAAASUVORK5CYII=', 'base64'),
  });
  await editor.locator('article[aria-labelledby="work-heading"] .professional-section-toggle').click();
  await editor.locator('#profile-city input').fill('Coral Gables');
  await editor.locator('article[aria-labelledby="links-heading"] .professional-section-toggle').click();
  await editor.locator('#profile-field-website input').fill('https://coach.example.invalid');
  await editor.getByRole('button', { name: 'Save public details', exact: true }).click();
  await editor.getByText('Public details saved.', { exact: true }).waitFor();
  assert.equal(details.version, routineVersion);
  assert.equal(details.details.location.city, 'Coral Gables');
  assert.equal(details.details.links.website_url, 'https://coach.example.invalid');
  assert.match(details.details.photo_path, /\/profile_.*\.png$/);
  assert.equal(details.details.introduction, 'I enjoy helping people feel at home in the gym.');
  assert.equal(details.profile, undefined);
  assert.equal(submitted, undefined);
  const previousDetails = details;
  await editor.locator('#profile-region select').selectOption('TX');
  await editor.locator('#profile-city input').fill('Austin');
  await editor.getByRole('button', { name: 'Save public details', exact: true }).click();
  await editor.getByText('Submit changes to your country or region for review.', { exact: true }).waitFor();
  assert.equal(details, previousDetails);

  await editor.locator('#profile-field-terms input').check();
  await editor.getByRole('button', { name: 'Submit updates for review', exact: true }).click();
  await editor.getByText('Your changes are awaiting review. Your current profile stays live.', { exact: true }).waitFor();
  assert.equal(submitted.action, 'profile_review');
  assert.equal(submitted.version, detailsVersion);
  assert.equal(submitted.profile.profile.location_state, 'TX');
  assert.equal(submitted.profile.profile.location_city, 'Austin');
  assert.equal(submitted.profile.profile.website_url, undefined);
  assert.equal(submitted.profile.profile.bio, 'Updated synthetic biography for profile submission.');
  assert.equal(submitted.profile.submit, true);
  assert.deepEqual(submitted.profile.categories, [{ service_category_id: category.service_category_id, is_primary: true, primary_specialty: 'strength', secondary_specialties: [] }]);
  assert.equal(submitted.profile.services[0].id, service.id);
  assert.equal(await editor.locator('article[aria-labelledby="offer-heading"] .professional-section-toggle').getAttribute('aria-expanded'), 'false');
  console.log(`${engine} approved profile: routine details saved immediately and a region change and bio were queued for review.`);
  await context.close();
} finally { await browser.close(); }
