import assert from "node:assert/strict";
import test from "node:test";
import { catalogChanged, fingerprintCatalog } from "../scripts/catalog-fingerprint.mjs";

const nutrition = [{ id: "meal", calories: 450 }];
const training = {
  generatedAt: "2026-12-06T00:00:00Z",
  exercises: [{ id: "squat", name: "Squat" }],
  workoutTemplates: [{ id: "workout", name: "Leg Day" }],
  workoutTemplateExercises: [{ id: "set", exerciseId: "squat", sets: 3 }],
};
const fingerprint = fingerprintCatalog(nutrition, training);

test("the catalog fingerprint ignores regeneration time and detects public data changes", () => {
  assert.equal(fingerprintCatalog(nutrition, { ...training, generatedAt: "2026-12-07T00:00:00Z" }), fingerprint);
  assert.notEqual(fingerprintCatalog([{ ...nutrition[0], calories: 500 }], training), fingerprint);
  assert.notEqual(fingerprintCatalog(nutrition, { ...training, exercises: [] }), fingerprint);
  assert.notEqual(fingerprintCatalog(nutrition, { ...training, workoutTemplates: [] }), fingerprint);
  assert.notEqual(fingerprintCatalog(nutrition, { ...training, workoutTemplateExercises: [] }), fingerprint);
});

test("refresh triggers only against a valid deployed fingerprint that differs", async () => {
  assert.equal(await catalogChanged(fingerprint, async () => Response.json({ fingerprint })), false);
  const other = fingerprintCatalog([], training);
  assert.equal(await catalogChanged(fingerprint, async () => Response.json({ fingerprint: other })), true);
  await assert.rejects(catalogChanged(fingerprint, async () => new Response(null, { status: 404 })), /unavailable/);
  await assert.rejects(catalogChanged(fingerprint, async () => Response.json({ fingerprint: "invalid" })), /Invalid production/);
});
