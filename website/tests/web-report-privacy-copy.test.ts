import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { renderLocalizedLegalDocument } from '../lib/legal-localization.ts';
import { getStageAnalysisMessages } from '../lib/i18n/stage-analysis-messages.ts';

for (const locale of ['en', 'es-419', 'pt-BR'] as const) {
  test(`${locale}: checkout and both legal documents distinguish upstream retention from result access`, () => {
    const copy = getStageAnalysisMessages(locale);
    assert.match(copy.checkout.mediaDisclosure, /StageLab/);
    assert.match(copy.checkout.mediaDisclosure, /OpenAI/);
    assert.match(copy.checkout.mediaDisclosure, /72/);
    assert.ok(copy.checkout.privacyPolicy.length > 0);
    const facts = {
      en: [/original filename/, /JPEG/, /frames or upload metadata/, /success, failure or an abandoned upload/, /from verified payment activation/, /not a deletion deadline/],
      'es-419': [/nombre original/, /JPEG/, /fotogramas o los metadatos de carga/, /éxito, un fallo o una carga abandonada/, /se verifica el pago y se activa el análisis/, /no es un plazo de eliminación/],
      'pt-BR': [/nome original/, /JPEG/, /quadros ou metadados de upload/, /sucesso, falha ou upload abandonado/, /verificação do pagamento e ativação da análise/, /não é um prazo de exclusão/],
    };
    for (const fact of facts[locale]) assert.match(copy.checkout.mediaDisclosure, fact);
    assert.doesNotMatch(JSON.stringify(copy), /deleted by StageLab|removed through StageLab|eliminan mediante su proceso|removidos pelo processo/);
    for (const doc of ['privacy', 'terms'] as const) {
      const html = renderLocalizedLegalDocument(doc, locale);
      assert.match(html, /OpenAI/);
      assert.match(html, /72/);
      assert.doesNotMatch(html, /Posing videos and\s+browser-extracted frames are uploaded/);
      assert.doesNotMatch(html, /removes it through its cleanup process/);
    }
    const photos = readFileSync(new URL(`../locales/${locale}/quick-analysis.ts`, import.meta.url), 'utf8');
    const upload = photos.match(/photosOnlyBody: "([^"]*)"/)?.[1];
    assert.ok(upload);
    assert.match(upload, /OpenAI/);
    assert.doesNotMatch(upload, /discarded after|descartan cuando|descartadas após/);
  });
}
