import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { getSafeAuthRedirect } from "../lib/auth-redirect.ts";
import { getCatalogMessages } from "../lib/i18n/catalog-messages.ts";
import { exerciseNames } from "../lib/i18n/exercise-names.ts";
import spanishGuides from "../locales/es-419/exercise-guides.ts";
import portugueseGuides from "../locales/pt-BR/exercise-guides.ts";
import {
  areLocalizedRoutesEnabled,
  getLocalizedRouteParams,
  getLocaleSwitchHref,
  isLocalizedIndexingEnabled,
  LOCALIZED_CATALOG_PATH_PREFIXES,
  LOCALIZED_MARKETING_PATHS,
  localizePathname,
  normalizeLocale,
  resolvePreferredLocale,
} from "../lib/i18n/config.ts";
import { getTranslation, interpolate, pluralize } from "../lib/i18n/translate.ts";
import {
  localizeExerciseName,
  localizeExerciseText,
  localizeNutritionProduct,
} from "../lib/i18n/catalog-content.ts";
import { getLocalizedTool, translateCalculatorText } from "../lib/i18n/calculator-content.ts";
import { getWorkoutGeneratorMessages, localizeWorkoutRecommendationReason } from "../lib/i18n/workout-generator-content.ts";
import { WORKOUT_GENERATOR_GOALS } from "../lib/workout-recommendations.ts";
import { tools } from "../lib/tools.ts";
import english from "../locales/en/marketing.ts";
import spanish from "../locales/es-419/marketing.ts";
import portuguese from "../locales/pt-BR/marketing.ts";
import englishQuickAnalysis from "../locales/en/quick-analysis.ts";
import spanishQuickAnalysis from "../locales/es-419/quick-analysis.ts";
import portugueseQuickAnalysis from "../locales/pt-BR/quick-analysis.ts";
import englishCatalog from "../locales/en/catalog.ts";
import spanishCatalog from "../locales/es-419/catalog.ts";
import portugueseCatalog from "../locales/pt-BR/catalog.ts";
import englishCalculators from "../locales/en/calculators.ts";
import spanishCalculators from "../locales/es-419/calculators.ts";
import portugueseCalculators from "../locales/pt-BR/calculators.ts";
import {
  inferLocalizedDocumentLocale,
  setDocumentLanguage,
} from "../scripts/finalize-localized-html.ts";

const projectRoot = process.cwd();

function leafPaths(value: unknown, prefix = ""): string[] {
  if (typeof value === "string") return [prefix];
  if (Array.isArray(value)) return value.flatMap((item, index) => leafPaths(item, `${prefix}[${index}]`));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => leafPaths(child, prefix ? `${prefix}.${key}` : key));
}

function stringLeaves(value: unknown, prefix = ""): Array<[string, string]> {
  if (typeof value === "string") return [[prefix, value]];
  if (Array.isArray(value)) return value.flatMap((item, index) => stringLeaves(item, `${prefix}[${index}]`));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => stringLeaves(child, prefix ? `${prefix}.${key}` : key));
}

function placeholders(value: string) {
  return [...value.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1]).sort();
}

test("locale normalization is conservative and supports the rollout locales", () => {
  assert.equal(normalizeLocale("en-US"), "en");
  assert.equal(normalizeLocale("es-MX"), "es-419");
  assert.equal(normalizeLocale("es-419"), "es-419");
  assert.equal(normalizeLocale("pt-BR"), "pt-BR");
  assert.equal(normalizeLocale("pt-PT"), "en");
  assert.equal(normalizeLocale("fr-FR"), "en");
});

test("locale preference precedence is explicit, authenticated, saved, browser, then English", () => {
  assert.equal(resolvePreferredLocale({ explicitLocale: "pt-BR", authenticatedLocale: "es-MX", savedLocale: "en", browserLocales: ["en-US"] }), "pt-BR");
  assert.equal(resolvePreferredLocale({ authenticatedLocale: "es-MX", savedLocale: "pt-BR", browserLocales: ["en-US"] }), "es-419");
  assert.equal(resolvePreferredLocale({ savedLocale: "pt-BR", browserLocales: ["es-MX"] }), "pt-BR");
  assert.equal(resolvePreferredLocale({ browserLocales: ["fr-FR", "es-MX"] }), "es-419");
  assert.equal(resolvePreferredLocale({ browserLocales: ["fr-FR"] }), "en");
});

test("localized marketing routes preserve English URLs and equivalent product paths", () => {
  assert.deepEqual(LOCALIZED_MARKETING_PATHS, [
    "/",
    "/logbook/",
    "/stagelab/",
    "/stagelab/start/",
    "/stagelab/coaches/start/",
    "/stagelab/quick-analysis/",
    "/stagelab/quick-analysis/result/",
    "/stagelab/posing-analysis/",
    "/stagelab/posing-analysis/result/",
    "/stagelab/complete-stage-analysis/",
    "/stagelab/complete-stage-analysis/result/",
    "/tools/workout-generator/",
    "/trust-safety/",
    "/professionals/join/",
    "/account/",
    "/account/professional-profile/",
    "/account/inquiries/",
    "/account/client-requests/",
    "/account/matches/",
    "/account/opportunities/",
  ]);
  assert.equal(localizePathname("/logbook/", "en"), "/logbook/");
  assert.equal(localizePathname("/logbook/", "es-419"), "/es/logbook/");
  assert.equal(localizePathname("/pt-br/stagelab/", "es-419"), "/es/stagelab/");
  assert.equal(getLocaleSwitchHref("/es/logbook/", "pt-BR"), "/pt-br/logbook/");
  assert.equal(getLocaleSwitchHref("/es/stagelab/quick-analysis/", "pt-BR"), "/pt-br/stagelab/quick-analysis/");
  assert.equal(getLocaleSwitchHref("/es/stagelab/start/?utm_source=instagram", "pt-BR"), "/pt-br/stagelab/start/?utm_source=instagram");
  assert.equal(getLocaleSwitchHref("/es/professionals/join/?utm_source=instagram", "pt-BR"), "/pt-br/professionals/join/?utm_source=instagram");
  assert.equal(localizePathname("/professionals/join/", "es-419"), "/es/professionals/join/");
  assert.equal(getLocaleSwitchHref("/account/?intent=professional#access_token=sample", "es-419"), "/es/account/?intent=professional#access_token=sample");
  assert.equal(localizePathname("/account/", "es-419"), "/es/account/");
  assert.equal(localizePathname("/account/professional-profile/", "pt-BR"), "/pt-br/account/professional-profile/");
  assert.equal(localizePathname("/account/inquiries/", "es-419"), "/es/account/inquiries/");
  assert.equal(localizePathname("/account/client-requests/", "pt-BR"), "/pt-br/account/client-requests/");
});

test("localized routes and indexing require separate opt-in flags", () => {
  assert.equal(areLocalizedRoutesEnabled({ NEXT_PUBLIC_ENABLE_LOCALIZED_ROUTES: "false" }), false);
  assert.equal(isLocalizedIndexingEnabled({ NEXT_PUBLIC_ENABLE_LOCALIZED_ROUTES: "true", ENABLE_LOCALIZED_INDEXING: "false" }), false);
  assert.equal(isLocalizedIndexingEnabled({ NEXT_PUBLIC_ENABLE_LOCALIZED_ROUTES: "true", ENABLE_LOCALIZED_INDEXING: "true" }), true);
});

test("localized route generation obeys the public route flag", () => {
  const previous = process.env.NEXT_PUBLIC_ENABLE_LOCALIZED_ROUTES;
  process.env.NEXT_PUBLIC_ENABLE_LOCALIZED_ROUTES = "false";
  assert.deepEqual(getLocalizedRouteParams(), []);
  process.env.NEXT_PUBLIC_ENABLE_LOCALIZED_ROUTES = "true";
  assert.equal(getLocalizedRouteParams().length, LOCALIZED_MARKETING_PATHS.length * 2);
  if (previous === undefined) delete process.env.NEXT_PUBLIC_ENABLE_LOCALIZED_ROUTES;
  else process.env.NEXT_PUBLIC_ENABLE_LOCALIZED_ROUTES = previous;
});

test("query-dependent professional profile routes render inside Suspense", () => {
  const routeSource = fs.readFileSync(path.join(projectRoot, "app/[locale]/[[...slug]]/page.tsx"), "utf8");
  const professionalProfileSource = fs.readFileSync(path.join(projectRoot, "app/account/professional-profile/page.tsx"), "utf8");

  assert.match(
    routeSource,
    /resolved\.page === "professional-account" \? \(\s*<Suspense fallback=\{null\}>\s*<ProfessionalProfileEditor \/>\s*<\/Suspense>/,
  );
  assert.match(professionalProfileSource, /<Suspense fallback=\{null\}>\s*<ProfessionalProfileEditor \/>\s*<\/Suspense>/);
});

test("Spanish and Portuguese dictionaries cover every English marketing leaf", () => {
  assert.deepEqual(leafPaths(spanish), leafPaths(english));
  assert.deepEqual(leafPaths(portuguese), leafPaths(english));
});

test("Quick Analysis dictionaries preserve key and interpolation-placeholder parity", () => {
  assert.deepEqual(leafPaths(spanishQuickAnalysis), leafPaths(englishQuickAnalysis));
  assert.deepEqual(leafPaths(portugueseQuickAnalysis), leafPaths(englishQuickAnalysis));

  const englishLeaves = new Map(stringLeaves(englishQuickAnalysis));
  for (const dictionary of [spanishQuickAnalysis, portugueseQuickAnalysis]) {
    for (const [key, value] of stringLeaves(dictionary)) {
      assert.deepEqual(placeholders(value), placeholders(englishLeaves.get(key) ?? ""), key);
    }
  }
});

test("exercise and nutrition dictionaries preserve key and interpolation-placeholder parity", () => {
  assert.deepEqual(leafPaths(spanishCatalog), leafPaths(englishCatalog));
  assert.deepEqual(leafPaths(portugueseCatalog), leafPaths(englishCatalog));

  const englishLeaves = new Map(stringLeaves(englishCatalog));
  for (const dictionary of [spanishCatalog, portugueseCatalog]) {
    for (const [key, value] of stringLeaves(dictionary)) {
      assert.deepEqual(placeholders(value), placeholders(englishLeaves.get(key) ?? ""), key);
    }
  }
});

test("calculator dictionaries cover all tools and preserve message structure", () => {
  assert.deepEqual(Object.keys(spanishCalculators), Object.keys(englishCalculators));
  assert.deepEqual(Object.keys(portugueseCalculators), Object.keys(englishCalculators));
  assert.deepEqual(leafPaths(spanishCalculators.shell), leafPaths(englishCalculators.shell));
  assert.deepEqual(leafPaths(portugueseCalculators.shell), leafPaths(englishCalculators.shell));
  assert.equal(Object.keys(spanishCalculators.toolTitles).length, tools.length);
  assert.equal(Object.keys(portugueseCalculators.toolTitles).length, tools.length);

  for (const tool of tools) {
    assert.notEqual(getLocalizedTool(tool.slug, "es-419").title, "");
    assert.notEqual(getLocalizedTool(tool.slug, "pt-BR").title, "");
  }
});

test("calculator presentation content localizes without changing canonical values", () => {
  assert.equal(translateCalculatorText("Calculate", "es-419"), "Calcular");
  assert.equal(translateCalculatorText("Calculate", "pt-BR"), "Calcular");
  assert.equal(translateCalculatorText("12 weeks out", "es-419"), "12 semanas para el show");
  assert.equal(translateCalculatorText("12 weeks out", "pt-BR"), "12 semanas para o show");
  assert.equal(translateCalculatorText("Men's Physique prep countdown", "es-419"), "Cuenta regresiva de preparación: Men's Physique");
  assert.equal(translateCalculatorText("Men's Physique prep countdown", "pt-BR"), "Contagem regressiva de preparação: Men's Physique");
  assert.equal(translateCalculatorText("Board shorts", "es-419"), "Shorts de Men's Physique");
  assert.equal(translateCalculatorText("Board shorts", "pt-BR"), "Bermuda de Men's Physique");
});

test("workout generator localizes presentation while preserving canonical recommendation values", () => {
  const spanishGenerator = getWorkoutGeneratorMessages("es-419");
  const portugueseGenerator = getWorkoutGeneratorMessages("pt-BR");
  assert.equal(WORKOUT_GENERATOR_GOALS[0].value, "weight-loss");
  assert.equal(spanishGenerator.tool.options.goals["weight-loss"], "Pérdida de peso");
  assert.equal(portugueseGenerator.tool.options.goals["weight-loss"], "Perda de peso");
  assert.equal(
    localizeWorkoutRecommendationReason("It is structured around 3 training days per week.", "es-419"),
    "Está estructurado para 3 días de entrenamiento por semana.",
  );
  assert.equal(localizePathname("/tools/workout-generator/", "es-419"), "/es/tools/workout-generator/");
  assert.equal(localizePathname("/tools/workout-generator/", "pt-BR"), "/pt-br/tools/workout-generator/");
});

test("database catalog content is localized at presentation while canonical identity and brands are preserved", () => {
  assert.equal(localizeExerciseName("Dumbbell Bench Press", "es-419"), "Press de banca con mancuernas");
  assert.equal(localizeExerciseName("Dumbbell Bench Press", "pt-BR"), "Supino reto com halteres");
  assert.equal(localizeExerciseText("Unreviewed coaching instruction.", "es-419"), "Unreviewed coaching instruction.");

  const product = {
    id: "stable-food-id",
    restaurantName: "Example Brand",
    productName: "Grilled Chicken Sandwich",
    category: "Sandwich",
    calories: 400,
    proteinG: 30,
    carbsG: 35,
    fatG: 12,
    fiberG: null,
    sugarG: null,
    sodiumMg: null,
    servingDescription: "1 serving",
    servingSizeValue: 1,
    servingSizeUnit: "serving",
    gramsPerServing: null,
    brandName: "Example Brand",
    sourceUrl: null,
    updatedAt: "2026-09-05T00:00:00.000Z",
  };
  const localized = localizeNutritionProduct(product, "es-419");
  assert.equal(localized.id, product.id);
  assert.equal(localized.restaurantName, product.restaurantName);
  assert.equal(localized.brandName, product.brandName);
  assert.notEqual(localized.productName, product.productName);
});

test("generated localized HTML receives the correct language before hydration", () => {
  const source = '<!doctype html><html lang="en" suppressHydrationWarning><body>Content</body></html>';
  assert.match(setDocumentLanguage(source, "en"), /<html lang="en"/);
  assert.match(setDocumentLanguage(source, "es-419"), /<html lang="es-419"/);
  assert.match(setDocumentLanguage(source, "pt-BR"), /<html lang="pt-BR"/);
  assert.equal(inferLocalizedDocumentLocale("es/logbook.html"), "es-419");
  assert.equal(inferLocalizedDocumentLocale("pt-br/stagelab/quick-analysis.html"), "pt-BR");
  assert.equal(inferLocalizedDocumentLocale("logbook.html"), null);

  const runtimeSource = fs.readFileSync(path.join(projectRoot, "components/localization/LocaleRuntime.tsx"), "utf8");
  const packageSource = fs.readFileSync(path.join(projectRoot, "package.json"), "utf8");
  assert.match(runtimeSource, /document\.documentElement\.lang = activeLocale/);
  assert.match(packageSource, /npm run localization:html/);
});

test("translation helpers interpolate, pluralize, and fall back without exposing raw keys", () => {
  assert.equal(interpolate("{count} profiles", { count: 12 }), "12 profiles");
  assert.equal(getTranslation({ greeting: "Hola" }, { greeting: "Hello" }, "greeting"), "Hola");
  assert.equal(getTranslation({}, { greeting: "Hello" }, "greeting"), "Hello");
  assert.equal(getTranslation({}, {}, "missing.key"), "");
  assert.equal(pluralize("es-419", 1, { one: "{count} perfil", other: "{count} perfiles" }), "1 perfil");
  assert.equal(pluralize("pt-BR", 2, { one: "{count} perfil", other: "{count} perfis" }), "2 perfis");
});

test("the live Hammer Curls guide is distinct from the alternating variation in the bootstrap catalog", () => {
  assert.equal(localizeExerciseName("Hammer Curls", "es-419"), "Curl martillo");
  assert.equal(localizeExerciseName("Hammer Curls", "pt-BR"), "Rosca martelo");
  for (const guides of [spanishGuides, portugueseGuides]) {
    assert.ok(guides["hammer-curls"]?.length);
    assert.notDeepEqual(guides["hammer-curls"], guides["alternate-hammer-curl"]);
  }
});

test("each catalog exercise has a translated title, labels and steps when supplied", () => {
  const seed = JSON.parse(fs.readFileSync(path.resolve(projectRoot, "../supabase/seed/training_bootstrap.json"), "utf8"));
  for (const [locale, guides] of [["es-419", spanishGuides], ["pt-BR", portugueseGuides]] as const) {
    const labels = getCatalogMessages(locale).exercise.labels;
    for (const exercise of seed.exercises) {
      const { name, slug, instructions, movementPattern, exerciseType, difficulty, equipment } = exercise;
      const context = `${locale} / ${slug}`;
      const title = exerciseNames[name]?.[locale === "es-419" ? 0 : 1];
      assert.ok(title?.trim(), context);
      assert.equal(localizeExerciseName(name, locale), title, context);
      assert.ok(labels.movementPatterns[movementPattern], context);
      assert.ok(labels.exerciseTypes[exerciseType], context);
      assert.ok(labels.difficulty[difficulty], context);
      for (const item of equipment) assert.ok(labels.equipment[item], context);
      if (!instructions.length) continue;
      const steps = guides[slug];
      assert.ok(steps && steps.length >= 3, context);
      assert.ok(steps.every((step) => step.trim() && !instructions.includes(step)), context);
    }
  }
});

test("authentication redirects accept only same-origin root-relative destinations", () => {
  const consultation = "/es/professionals/example/#request-consultation";
  assert.equal(getSafeAuthRedirect(consultation), consultation);
  assert.equal(getSafeAuthRedirect("/es/logbook/"), "/es/logbook/");
  assert.equal(getSafeAuthRedirect("//evil.example/path"), "/account/");
  assert.equal(getSafeAuthRedirect("https://evil.example/path"), "/account/");
  assert.equal(getSafeAuthRedirect("/\\evil.example"), "/account/");
});

test("SEO rollout excludes localized routes until indexing review is enabled", () => {
  const envExample = fs.readFileSync(path.join(projectRoot, ".env.example"), "utf8");
  const sitemapSource = fs.readFileSync(path.join(projectRoot, "scripts/generate-sitemaps.ts"), "utf8");
  const routeSource = fs.readFileSync(path.join(projectRoot, "app/[locale]/[[...slug]]/page.tsx"), "utf8");

  assert.match(envExample, /NEXT_PUBLIC_ENABLE_LOCALIZED_ROUTES=false/);
  assert.match(envExample, /ENABLE_LOCALIZED_INDEXING=false/);
  assert.match(sitemapSource, /isLocalizedIndexingEnabled\(\)/);
  assert.match(routeSource, /index: false, follow: false/);
  assert.match(routeSource, /localizedAlternates: true/);
});

test("deferred private flows stay outside the localized route allowlist", () => {
  for (const pathName of ["/sign-in/", "/shop/"]) {
    assert.equal(LOCALIZED_MARKETING_PATHS.includes(pathName as never), false);
  }
  assert.equal(LOCALIZED_MARKETING_PATHS.includes("/stagelab/quick-analysis/"), true);
  assert.equal(LOCALIZED_MARKETING_PATHS.includes("/stagelab/quick-analysis/result/"), true);
});

test("localized pages preserve supported routes and identify deferred destinations as English", () => {
  const home = fs.readFileSync(path.join(projectRoot, "components/localization/LocalizedHomePage.tsx"), "utf8");
  const product = fs.readFileSync(path.join(projectRoot, "components/localization/LocalizedProductPage.tsx"), "utf8");
  const header = fs.readFileSync(path.join(projectRoot, "components/Header.tsx"), "utf8");
  const footer = fs.readFileSync(path.join(projectRoot, "components/Footer.tsx"), "utf8");

  assert.match(home, /StageAnalysisProducts locale=\{locale\} source="home-analyses"/);
  assert.match(product, /localizePathname\(getQuickAnalysisEntryHref\("stagelab"\), locale\)/);
  assert.match(home, /hrefLang=\{locale === "en" \? undefined : "en"\}/);
  assert.match(header, /href=\{href\("\/professionals\/"\)\}/);
  assert.match(header, /signedInHref=\{href\("\/account\/"\)\}/);
  assert.match(footer, /hrefLang=\{englishOnlyHrefLang\}/);
  assert.match(footer, /localizePathname\("\/privacy-policy\/", locale\)/);
  assert.deepEqual(LOCALIZED_CATALOG_PATH_PREFIXES, ["/calculators/", "/exercises/", "/workouts/", "/nutrition/", "/professionals/"]);
  assert.equal(localizePathname("/calculators/protein-calculator/", "es-419"), "/es/calculators/protein-calculator/");
  assert.equal(localizePathname("/exercises/dumbbell-bench-press/", "es-419"), "/es/exercises/dumbbell-bench-press/");
  assert.equal(localizePathname("/workouts/3-day-full-body-split/", "es-419"), "/es/workouts/3-day-full-body-split/");
  assert.equal(localizePathname("/nutrition/chipotle/high-protein/", "pt-BR"), "/pt-br/nutrition/chipotle/high-protein/");
  assert.equal(localizePathname("/professionals/", "es-419"), "/es/professionals/");
  assert.equal(localizePathname("/professionals/", "pt-BR"), "/pt-br/professionals/");
  for (const pathName of ["/shop/", "/blog/"]) {
    assert.equal(localizePathname(pathName, "es-419"), "/es/");
    assert.equal(localizePathname(pathName, "pt-BR"), "/pt-br/");
  }
});

test("analytics preserves event names while adding only a non-sensitive locale dimension", () => {
  const source = fs.readFileSync(path.join(projectRoot, "lib/analytics.ts"), "utf8");
  assert.match(source, /locale: localeFromPathname/);
  assert.doesNotMatch(source, /context_text|photo|body_fat|stage_readiness/);
});

test("shared analytics consent follows the active localized route", () => {
  const consentSource = fs.readFileSync(path.join(projectRoot, "components/AnalyticsConsent.tsx"), "utf8");
  const shellSource = fs.readFileSync(path.join(projectRoot, "lib/i18n/shell-messages.ts"), "utf8");
  assert.match(consentSource, /localeFromPathname\(pathname\)/);
  assert.match(consentSource, /consentMessages\.accept/);
  assert.match(consentSource, /localizePathname\("\/privacy-policy\/", locale\)/);
  assert.match(consentSource, /hrefLang=\{locale\}/);
  assert.match(shellSource, /Aceptar Google Analytics/);
  assert.match(shellSource, /Aceitar Google Analytics/);
});
