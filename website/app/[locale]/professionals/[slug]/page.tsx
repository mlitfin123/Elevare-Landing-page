import { notFound } from "next/navigation";
import LocalizedMarketingRoute, { generateMetadata as generateMarketingMetadata } from "@/app/[locale]/[[...slug]]/page";
import { LocalizedProfessionalRoutePage } from "@/components/marketplace/ProfessionalRouteContent";
import { areLocalizedRoutesEnabled, localeFromSegment } from "@/lib/i18n/config";
import { hasMarketplaceFilterSearchParams } from "@/lib/marketplace-seo";
import { buildProfessionalRouteMetadata } from "@/lib/professional-route-metadata";

type ProfileRouteProps = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// Profiles read current public records per request. Keep them out of the
// catalog catch-all's static fallback without changing its static generation.
export async function generateMetadata({ params, searchParams }: ProfileRouteProps) {
  const { locale: segment, slug } = await params;
  const locale = localeFromSegment(segment);
  if (!locale || locale === "en" || !areLocalizedRoutesEnabled()) return {};
  if (slug === "join") {
    return generateMarketingMetadata({ params: Promise.resolve({ locale: segment, slug: ["professionals", "join"] }), searchParams });
  }
  return buildProfessionalRouteMetadata(slug, locale, hasMarketplaceFilterSearchParams(await searchParams));
}

export default async function LocalizedProfileRoute({ params }: ProfileRouteProps) {
  const { locale: segment, slug } = await params;
  const locale = localeFromSegment(segment);
  if (!locale || locale === "en" || !areLocalizedRoutesEnabled()) notFound();
  if (slug === "join") {
    return <LocalizedMarketingRoute params={Promise.resolve({ locale: segment, slug: ["professionals", "join"] })} />;
  }
  return <LocalizedProfessionalRoutePage slug={slug} locale={locale} />;
}
