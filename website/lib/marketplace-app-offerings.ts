import { z } from "zod";

const appOfferingSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1),
  description: z.string().nullable(),
  duration_minutes: z.number().int().positive().nullable(),
  delivery_mode: z.enum(["in_person", "online", "both"]),
  price_cents: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  pricing_basis: z.enum(["per_appointment", "package", "ongoing_period"]),
  billing_period: z.enum(["weekly", "monthly", "quarterly"]).nullable(),
}).refine((offering) => (offering.pricing_basis === "ongoing_period") === (offering.billing_period !== null));

export type MarketplaceAppOffering = z.infer<typeof appOfferingSchema>;

const appCategorySchema = z.object({
  category_slug: z.string(),
  offerings: z.array(z.unknown()),
});

export function readPublicAppOfferings(data: unknown) {
  if (!Array.isArray(data)) return [];
  return data.flatMap((entry) => {
    const category = appCategorySchema.safeParse(entry);
    if (!category.success) return [];
    return category.data.offerings.flatMap((value) => {
      const offering = appOfferingSchema.safeParse(value);
      return offering.success ? [{ ...offering.data, categorySlug: category.data.category_slug }] : [];
    });
  });
}
