// This diff only chooses which editor controls and payloads to use. The
// database classifies text against the live listing and enforces permissions.
const contentFields = {
  bio: "bio", introduction: "website_introduction", coachingStyle: "coaching_approach",
  languages: "languages", availabilityDetails: "availability_details",
} as const;
const pricing = ["priceFrom", "priceTo", "pricingBasis", "contactForPricing", "currencyCode"];
const routineFields = [...pricing, "acceptanceStatus", "availabilityWindows"];
const publicDetails = ["profilePhotoUrl", "websiteUrl", "websiteLinkText", "instagramUrl", "facebookUrl",
  "tiktokUrl", "youtubeUrl", "linkedinUrl"];

type Fields = Record<string, unknown>;
type Snapshot = {
  form: Fields;
  services: (Fields & { id: string })[];
  credentials: unknown[];
  categories: unknown[];
  documents: unknown[];
  photo: unknown;
  removeCurrentPhoto: boolean;
};

function differs(a: unknown, b: unknown) {
  return JSON.stringify(a) !== JSON.stringify(b);
}

export function planWebsiteEdits(saved: string, edited: string, sameRegion: boolean) {
  const before: Snapshot = JSON.parse(saved || edited);
  const after: Snapshot = JSON.parse(edited);
  const changed = (field: string) => differs(before.form[field], after.form[field]);
  const details = sameRegion ? [...publicDetails, "city", "serviceArea"] : publicDetails;
  const content: Fields = {};
  for (const [field, column] of Object.entries(contentFields)) {
    if (changed(field)) {
      const value = after.form[field];
      content[column] = typeof value === "string" ? value.trim() : value;
    }
  }
  const changedServiceIds = after.services.filter((service) => {
    const prior = before.services.find((entry) => entry.id === service.id);
    return prior && (changed("currencyCode") || pricing.some((field) => differs(prior[field], service[field])));
  }).map((service) => service.id);
  const hasPricingOrAvailability = routineFields.some(changed) || changedServiceIds.length > 0;
  const serviceScope = (rows: Snapshot["services"]) => rows.map((row) =>
    Object.fromEntries(Object.entries(row).filter(([key]) => !pricing.includes(key))));
  const hasMaterial = Object.keys(after.form).some((key) =>
    changed(key) && !details.includes(key) && !routineFields.includes(key) && !Object.hasOwn(contentFields, key))
    || differs(before.categories, after.categories) || differs(before.credentials, after.credentials)
    || differs(before.documents, after.documents) || differs(serviceScope(before.services), serviceScope(after.services));
  return {
    content, changedServiceIds, hasPricingOrAvailability, hasMaterial,
    hasRoutine: hasPricingOrAvailability || Object.keys(content).length > 0,
    hasDetails: details.some(changed) || differs(before.photo, after.photo) || before.removeCurrentPhoto !== after.removeCurrentPhoto,
  };
}

export type WebsiteEditResult = {
  id: string;
  updated_at: string;
  published: boolean;
  review_requested: boolean;
  review_fields: string[];
};
