import { ProfessionalRouteContent } from "@/components/marketplace/ProfessionalRouteContent";
import { buildProfessionalRouteMetadata } from "@/lib/professional-route-metadata";
import { hasMarketplaceFilterSearchParams } from "@/lib/marketplace-seo";

type ProfessionalRoutePageProps = {
  params: Promise<{
    slug: string;
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamicParams = true;

export async function generateMetadata({ params, searchParams }: ProfessionalRoutePageProps) {
  const { slug } = await params;
  return buildProfessionalRouteMetadata(slug, "en", hasMarketplaceFilterSearchParams(await searchParams));
}

export default async function ProfessionalRoutePage({ params }: ProfessionalRoutePageProps) {
  const { slug } = await params;
  return <ProfessionalRouteContent slug={slug} />;
}
