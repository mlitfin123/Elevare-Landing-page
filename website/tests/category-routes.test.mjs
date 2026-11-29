import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

async function loadRoute(path, mocks = {}) {
  const exports = {};
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: name => mocks[name] ?? {} });
  return exports;
}

test('professional routes resolve current database categories at request time', async () => {
  const marketplace = {
    getMarketplaceCategories() { throw new Error('Request-only catalog read during static generation'); },
  };
  const route = await loadRoute('../app/professionals/[slug]/page.tsx', { '@/lib/marketplace': marketplace });
  assert.equal(route.dynamicParams, true);
  assert.equal(route.generateStaticParams, undefined);

  const localized = await loadRoute('../app/[locale]/[[...slug]]/page.tsx', {
    '@/lib/marketplace': marketplace,
    '@/lib/i18n/config': { getLocalizedRouteParams: () => [{ locale: 'es', slug: [] }], localeToSegment: value => value.split('-')[0] },
    '@/lib/training': { getAllExercises: async () => [{ slug: 'squat' }], getAllWorkoutTemplates: async () => [{ slug: 'beginner' }] },
    '@/lib/nutrition': { getNutritionRestaurants: async () => [{ slug: 'example' }] },
    '@/lib/training-data': { EXERCISE_MUSCLE_CATEGORIES: [], EXERCISE_EQUIPMENT_CATEGORIES: [], WORKOUT_GOALS: [] },
    '@/lib/nutrition-pages': { fastFoodNutritionViews: [], restaurantNutritionViews: [] },
    '@/lib/tools': { tools: [] },
  });
  assert.equal(localized.dynamicParams, true);
  const params = await localized.generateStaticParams();
  for (const locale of ['es', 'pt']) {
    assert.ok(params.some(row => row.locale === locale && row.slug.join('/') === 'exercises/squat'));
    assert.ok(params.some(row => row.locale === locale && row.slug.join('/') === 'professionals'));
    assert.ok(!params.some(row => row.locale === locale && row.slug[0] === 'professionals' && row.slug.length > 1));
  }
});

for (const segment of ['es', 'pt-br']) {
  test(`${segment} profiles bypass catalog static fallback and preserve the join route`, async () => {
    const locale = segment === 'es' ? 'es-419' : 'pt-BR';
    const Profile = () => null, Marketing = () => null;
    const route = await loadRoute('../app/[locale]/professionals/[slug]/page.tsx', {
      '@/lib/i18n/config': { localeFromSegment: () => locale, areLocalizedRoutesEnabled: () => true },
      '@/lib/marketplace-seo': { hasMarketplaceFilterSearchParams: query => Boolean(query.specialty) },
      '@/lib/professional-route-metadata': { buildProfessionalRouteMetadata: async (slug, language, filtered) => ({ slug, language, filtered }) },
      '@/components/marketplace/ProfessionalRouteContent': { LocalizedProfessionalRoutePage: Profile },
      '@/app/[locale]/[[...slug]]/page': {
        __esModule: true,
        default: Marketing,
        generateMetadata: async ({ params }) => (await params).slug.join('/'),
      },
      'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    });
    // No generateStaticParams means these request-backed records cannot enter
    // the catalog catch-all's blocking static fallback. No force-dynamic flag.
    assert.equal(route.generateStaticParams, undefined);
    assert.equal(route.dynamic, undefined);
    const params = Promise.resolve({ locale: segment, slug: 'alex-morgan' });
    const metadata = await route.generateMetadata({ params, searchParams: Promise.resolve({ specialty: 'Strength' }) });
    assert.equal(metadata.slug, 'alex-morgan'); assert.equal(metadata.language, locale); assert.equal(metadata.filtered, true);
    const page = await route.default({ params });
    assert.equal(page.type, Profile); assert.equal(page.props.slug, 'alex-morgan'); assert.equal(page.props.locale, locale);
    const joinParams = Promise.resolve({ locale: segment, slug: 'join' });
    assert.equal(await route.generateMetadata({ params: joinParams, searchParams: Promise.resolve({}) }), 'professionals/join');
    const join = await route.default({ params: joinParams });
    assert.equal(join.type, Marketing);
    assert.equal((await join.props.params).locale, segment);
    assert.equal((await join.props.params).slug.join('/'), 'professionals/join');
  });
}
