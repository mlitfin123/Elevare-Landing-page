import { notFound } from "next/navigation";
import { ProfessionalRecruitmentLanding } from "@/components/marketplace/ProfessionalRecruitmentLanding";
import {
  areLocalizedRoutesEnabled,
  isLocalizedIndexingEnabled,
  localeFromSegment,
  localeToSegment,
  localizePathname,
  SUPPORTED_LOCALES,
} from "@/lib/i18n/config";
import { getProfessionalAcquisitionCopy } from "@/lib/professional-acquisition";
import { buildMetadata } from "@/lib/site";

type Props = { params: Promise<{ locale: string }> };

export function generateStaticParams() {
  return areLocalizedRoutesEnabled()
    ? SUPPORTED_LOCALES.filter((locale) => locale !== "en").map((locale) => ({ locale: localeToSegment(locale) }))
    : [];
}

export async function generateMetadata({ params }: Props) {
  const locale = localeFromSegment((await params).locale);
  if (!locale || !areLocalizedRoutesEnabled()) return {};

  const { seo } = getProfessionalAcquisitionCopy(locale);
  return buildMetadata({
    title: seo.title,
    description: seo.description,
    pathname: localizePathname("/professionals/join/", locale),
    locale,
    localizedAlternates: true,
    robots: { index: isLocalizedIndexingEnabled(), follow: true },
  });
}

export default async function LocalizedProfessionalRecruitmentPage({ params }: Props) {
  const locale = localeFromSegment((await params).locale);
  if (!locale || !areLocalizedRoutesEnabled()) notFound();

  return <ProfessionalRecruitmentLanding locale={locale} />;
}
