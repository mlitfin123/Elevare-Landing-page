import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as seo from '../lib/marketplace-seo.ts';
import * as helpers from '../lib/marketplace-helpers.ts';
import * as site from '../lib/site.ts';
import * as config from '../lib/i18n/config.ts';
import * as copy from '../lib/i18n/marketplace-content.ts';
const professional = { displayName: 'Alex Morgan', profileSlug: 'alex-morgan', professionalTitle: 'Nutrition Coach', profilePhotoUrl: 'https://example.invalid/alex.jpg', city: 'Miami', state: 'FL', countryCode: 'US', serviceModes: ['online'], remoteAvailable: true, categories: [{ id: 'nutrition', slug: 'nutrition', label: 'Nutrition', isPrimary: true }] };
const modules = {
  '@/lib/marketplace': { getMarketplaceCategoryBySlug: async () => null, getMarketplaceProfessionalBySlug: async () => professional, getMarketplaceProfessionals: async () => [professional] },
  '@/lib/marketplace-seo': seo, '@/lib/marketplace-helpers': helpers, '@/lib/site': site, '@/lib/i18n/config': config, '@/lib/i18n/marketplace-content': copy,
};
const exports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../lib/professional-route-metadata.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, require: name => { assert.ok(modules[name], name); return modules[name]; } });
for (const locale of ['en', 'es-419', 'pt-BR']) {
  test(`professional metadata preserves ${locale} description, canonical and social image`, async () => {
    const metadata = await exports.buildProfessionalRouteMetadata('alex-morgan', locale);
    const localized = copy.getLocalizedProfessionalMetadataCopy(locale, professional.displayName, professional.professionalTitle, copy.localizeMarketplaceLocation(helpers.formatPublicLocationLabel(professional), locale));
    const canonical = config.localizePathname('/professionals/alex-morgan/', locale);
    assert.equal(metadata.alternates.canonical, canonical);
    assert.equal(metadata.openGraph.url, site.absoluteUrl(canonical));
    assert.equal(metadata.description, locale === 'en' ? seo.buildMarketplaceProfessionalMetaDescription(professional) : localized.description);
    assert.equal(metadata.title.absolute, metadata.openGraph.title);
    assert.match(metadata.title.absolute, /Alex Morgan/);
    assert.equal(metadata.openGraph.images[0].url, professional.profilePhotoUrl);
    assert.equal(metadata.twitter.images[0], professional.profilePhotoUrl);
    if (locale !== 'en' && !config.isLocalizedIndexingEnabled()) assert.deepEqual({ ...metadata.robots }, { index: false, follow: false });
  });
}
