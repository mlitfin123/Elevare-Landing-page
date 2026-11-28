import { getMarketplaceCategoryBySlug, getMarketplaceProfessionalBySlug, getMarketplaceProfessionals } from "@/lib/marketplace";
import { formatPublicLocationLabel } from "@/lib/marketplace-helpers";
import {
  buildMarketplaceCategoryMetaDescription,
  buildMarketplaceProfessionalMetaDescription,
  buildMarketplaceProfessionalSeoTitle,
  getMarketplaceCategorySeoLabel,
  isMarketplaceCategoryIndexable,
} from "@/lib/marketplace-seo";
import { buildMetadata } from "@/lib/site";
import type { Locale } from "@/lib/i18n/config";
import { isLocalizedIndexingEnabled } from "@/lib/i18n/config";
import {
  getLocalizedProfessionalMetadataCopy,
  localizeMarketplaceCategory,
  localizeMarketplaceLocation,
  localizeProfessionalPath,
  marketplaceText,
} from "@/lib/i18n/marketplace-content";

export async function buildProfessionalRouteMetadata(
  slug: string,
  locale: Locale = "en",
  filteredSearch = false,
) {
  const [category, professional, professionals] = await Promise.all([
    getMarketplaceCategoryBySlug(slug),
    getMarketplaceProfessionalBySlug(slug),
    getMarketplaceProfessionals(),
  ]);

  if (professional) {
    const primaryCategory = professional.categories.find((entry) => entry.isPrimary) ?? professional.categories[0] ?? null;
    const localizedCategory = primaryCategory ? localizeMarketplaceCategory(primaryCategory, locale) : null;
    const role = professional.professionalTitle || localizedCategory?.label || marketplaceText(locale, "Profile");
    const copy = getLocalizedProfessionalMetadataCopy(
      locale,
      professional.displayName,
      role,
      localizeMarketplaceLocation(formatPublicLocationLabel(professional), locale),
    );
    return buildMetadata({
      title: locale === "en" ? buildMarketplaceProfessionalSeoTitle(professional) : copy.title,
      description: locale === "en" ? buildMarketplaceProfessionalMetaDescription(professional) : copy.description,
      pathname: localizeProfessionalPath(`/professionals/${professional.profileSlug}`, locale),
      imageUrl: professional.profilePhotoUrl ?? undefined,
      locale,
      localizedAlternates: locale !== "en",
      robots: locale !== "en" && !isLocalizedIndexingEnabled() ? { index: false, follow: false } : undefined,
    });
  }

  if (category) {
    const isIndexable = isMarketplaceCategoryIndexable(category, professionals);

    return buildMetadata({
      title: `${locale === "en" ? getMarketplaceCategorySeoLabel(category) : localizeMarketplaceCategory(category, locale).label} | Elevare`,
      description: locale === "en" ? buildMarketplaceCategoryMetaDescription(category) : localizeMarketplaceCategory(category, locale).shortDescription ?? category.shortDescription ?? "",
      pathname: localizeProfessionalPath(`/professionals/${category.slug}`, locale),
      locale,
      localizedAlternates: locale !== "en",
      robots: !isIndexable || filteredSearch || (locale !== "en" && !isLocalizedIndexingEnabled()) ? { index: false, follow: true } : undefined,
    });
  }

  return buildMetadata({
    title: marketplaceText(locale, "Profile page not found"),
    description: marketplaceText(locale, "The requested marketplace profile could not be found."),
    pathname: localizeProfessionalPath(`/professionals/${slug}`, locale),
    locale,
    localizedAlternates: locale !== "en",
    robots: { index: false, follow: false },
  });
}

