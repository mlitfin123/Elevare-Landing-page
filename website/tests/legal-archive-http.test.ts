import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { GET } from '../app/legal/archive/[document]/[version]/route.ts';

for (const [document, version] of [['terms', '2026-09-07'], ['privacy', '2026-09-11'], ['terms', '2026-11-28'], ['privacy', '2026-11-28'], ['terms', '2026-12-22'], ['privacy', '2026-12-22']]) {
  test(`archive route returns exact ${document} ${version} evidence bytes`, async () => {
    const response = await GET(new Request('http://localhost/'), { params: Promise.resolve({ document, version }) });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), fs.readFileSync(`public/legal/archive/${document}/${version}.html`, 'utf8'));
    assert.match(response.headers.get('cache-control')!, /immutable/);
  });
}
test('archive route rejects unsupported documents, traversal and missing versions', async () => {
  for (const [document, version] of [['other', '2026-09-07'], ['../privacy', '2026-09-11'], ['privacy', '../legal.ts'], ['privacy', '1900-01-01']]) {
    const response = await GET(new Request('http://localhost/'), { params: Promise.resolve({ document, version }) });
    assert.equal(response.status, 404);
  }
});
