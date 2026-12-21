import assert from "node:assert/strict";
import test from "node:test";
import { planWebsiteEdits } from "../lib/website-profile-edits.ts";
import { requestProfessionalPublication } from "../lib/professional-publication-response.ts";
import { invalidationTargets } from "../lib/professional-cache.ts";

const baseline = {
  form: {
    bio: "My approved background.", introduction: "Hi!", coachingStyle: "I listen.", languages: ["Português"],
    displayName: "Example", professionalTitle: "Coach", publicHeadline: "Strength training",
    yearsExperience: "5", availabilityDetails: "Mon", availabilityWindows: ["mornings"], acceptanceStatus: "accepting",
    countryCode: "BR", state: "SP", city: "São Paulo", serviceRadius: "10", priceFrom: "50",
  },
  services: [{ id: "existing", name: "Strength", description: "Group", priceFrom: "50" }],
  categories: [{ service_category_id: "strength", primary_specialty: "squat" }],
  credentials: [{ credentialName: "Training" }], documents: [], photo: null, removeCurrentPhoto: false,
};
const diff = (edit: (copy: typeof baseline) => void, local = true) => {
  const copy = structuredClone(baseline);
  edit(copy);
  return planWebsiteEdits(JSON.stringify(baseline), JSON.stringify(copy), local);
};

test("the live editor sends only changed public text for server assessment", () => {
  const update = diff(({ form }) => {
    form.introduction = " Bienvenidos ";
    form.coachingStyle = "Eu adapto cada treino.";
    form.languages.push("Español");
    form.availabilityDetails = "Evenings";
  });
  assert.equal(update.hasMaterial, false);
  assert.equal(update.hasRoutine, true);
  assert.equal(update.hasPricingOrAvailability, false);
  assert.deepEqual(update.content, {
    website_introduction: "Bienvenidos", coaching_approach: "Eu adapto cada treino.",
    languages: ["Português", "Español"], availability_details: "Evenings",
  });
  assert.equal(diff(() => {}).hasRoutine, false);
  assert.deepEqual(diff(({ form }) => { form.bio = "I am a certified specialist."; }).content,
    { bio: "I am a certified specialist." });
});

test("separate approved pricing from new services and changes to service scope", () => {
  const price = diff(({ services, form }) => {
    services[0].priceFrom = "85";
    form.acceptanceStatus = "waitlist";
    form.availabilityWindows = ["weekends"];
  });
  assert.equal(price.hasMaterial, false);
  assert.deepEqual(price.changedServiceIds, ["existing"]);
  const mixed = diff(({ services, form }) => {
    form.bio = "Welcome!";
    services[0].priceFrom = "90";
    services[0].description = "Change in scope";
    services.push({ ...services[0], id: "new-service" });
  });
  assert.ok(mixed.hasMaterial && mixed.hasRoutine);
  assert.deepEqual(mixed.changedServiceIds, ["existing"]);
  assert.ok(diff(({ services }) => { services[0].description = "Changed"; }).hasMaterial);
  assert.ok(diff(({ services }) => { services.pop(); }).hasMaterial);
  assert.ok(diff(({ services }) => { services.push({ ...services[0], id: "new-service" }); }).hasMaterial);
});

test("all unrecognized fields, identity, credentials, categories and specialties stay on the review path", () => {
  for (const key of ["professionalTitle", "displayName", "yearsExperience", "publicHeadline", "countryCode", "serviceRadius", "futureField"]) {
    const update = diff(({ form }) => Object.assign(form, { [key]: "new" }));
    assert.ok(update.hasMaterial && !update.hasRoutine, key);
  }
  assert.ok(diff(({ categories }) => { categories[0].primary_specialty = "diet"; }).hasMaterial);
  assert.ok(diff(({ categories }) => { categories.push({ ...categories[0], service_category_id: "nutrition" }); }).hasMaterial);
  assert.ok(diff(({ credentials }) => { credentials[0].credentialName = "New license"; }).hasMaterial);
  assert.ok(diff(({ form }) => { form.city = "Campinas"; }).hasDetails);
  assert.ok(diff(({ form }) => { form.city = "Rio"; }, false).hasMaterial);
});

test("mixed saves, delayed updates, validation errors and unknown outcomes remain distinct", async () => {
  const send = (record: unknown, status = 200) => requestProfessionalPublication(
    { action: "website_edits", edits: { content: { bio: "Olá" } } }, "local-test",
    async () => Response.json(status === 200 ? { record, propagation: "delayed" } : { error: record }, { status }),
  );
  const record = { id: "id", updated_at: "time", published: true, review_requested: true, review_fields: ["bio"] };
  const result = await send(record);
  assert.deepEqual(result.data, record);
  assert.equal(result.propagation, "delayed");
  for (const code of ["website_content_blocked", "website_review_attestation_required", "website_review_already_pending"]) {
    assert.equal((await send(code, 422)).error?.code, code);
  }
  assert.equal((await send({ id: "missing-outcome" })).error?.code, "network");
  assert.equal((await send(null, 409)).error?.code, "conflict");
});

test("the publication event expires profile, directory and category pages in all three locales", () => {
  const { paths, tags } = invalidationTargets({
    professional_id: "profile", slugs: ["coach"], categories: ["fitness"], locations: ["br-sp"],
    revision: 2, delivered_revision: 1, collection_changed: true,
  });
  for (const locale of ["", "/es", "/pt-br"]) {
    assert.ok(paths.includes(locale + "/professionals/coach/"));
    assert.ok(paths.includes(locale + "/professionals/fitness/"));
    assert.ok(paths.includes(locale + "/professionals/"));
  }
  assert.ok(tags.includes("professional:profile") && tags.includes("professionals"));
});
