import { Suspense } from "react";
import { notFound } from "next/navigation";
import { StructuredData } from "@/components/StructuredData";
import { TrackedLink } from "@/components/TrackedLink";
import { NutritionExplorerFallback } from "@/components/nutrition/NutritionExplorerFallback";
import { LogbookCTA } from "@/components/nutrition/LogbookCTA";
import { NutritionDisclaimer } from "@/components/nutrition/NutritionDisclaimer";
import { NutritionExplorer } from "@/components/nutrition/NutritionExplorer";
import { RelatedNutritionLinks } from "@/components/nutrition/RelatedNutritionLinks";
import { getNutritionRestaurants, getRelatedRestaurants, getRestaurantBySlug } from "@/lib/nutrition";
import {
  buildNutritionItemListSchema,
  filterAndSortNutritionItems,
  nutritionVariantConfig,
} from "@/lib/nutrition-data";
import {
  getRestaurantVariantCopy,
  getRestaurantViewLinks,
  isNutritionVariantIndexable,
  isRestaurantNutritionView,
  nutritionToolLinks,
  restaurantNutritionViews,
} from "@/lib/nutrition-pages";
import { absoluteUrl, buildMetadata } from "@/lib/site";

type RestaurantNutritionVariantPageProps = {
  params: Promise<{
    restaurantSlug: string;
    view: string;
  }>;
};

const emptyFilters = {
  search: "",
  maxCalories: "",
  minProtein: "",
  maxCarbs: "",
  maxFat: "",
  category: "",
  hideExtras: true,
};

export const dynamicParams = false;

export async function generateStaticParams() {
  const restaurants = await getNutritionRestaurants();

  return restaurants.flatMap((restaurant) =>
    restaurantNutritionViews.map((view) => ({
      restaurantSlug: restaurant.slug,
      view,
    })),
  );
}

export async function generateMetadata({ params }: RestaurantNutritionVariantPageProps) {
  const { restaurantSlug, view } = await params;

  if (!isRestaurantNutritionView(view)) {
    return buildMetadata({
      title: "Restaurant Nutrition View",
      description: "The requested nutrition view could not be found.",
      pathname: `/nutrition/${restaurantSlug}/${view}`,
      localizedAlternates: true,
    });
  }

  const restaurantData = await getRestaurantBySlug(restaurantSlug);

  if (!restaurantData) {
    return buildMetadata({
      title: "Restaurant Nutrition View",
      description: "The requested nutrition view could not be found.",
      pathname: `/nutrition/${restaurantSlug}/${view}`,
      localizedAlternates: true,
    });
  }

  const pageCopy = getRestaurantVariantCopy(restaurantData.summary.name, restaurantData.summary.slug, view);
  const variantItems = filterAndSortNutritionItems({
    items: restaurantData.items,
    variant: pageCopy.variant,
    filters: emptyFilters,
    sort: nutritionVariantConfig[pageCopy.variant].defaultSort,
  });

  return buildMetadata({
    title: pageCopy.title,
    description: pageCopy.description,
    pathname: pageCopy.pathname,
    localizedAlternates: true,
    robots: isNutritionVariantIndexable(variantItems) ? undefined : { index: false, follow: true },
  });
}

export default async function RestaurantNutritionVariantPage({
  params,
}: RestaurantNutritionVariantPageProps) {
  const { restaurantSlug, view } = await params;

  if (!isRestaurantNutritionView(view)) {
    notFound();
  }

  const restaurantData = await getRestaurantBySlug(restaurantSlug);

  if (!restaurantData) {
    notFound();
  }

  const [relatedRestaurants] = await Promise.all([getRelatedRestaurants(restaurantData.summary)]);
  const pageCopy = getRestaurantVariantCopy(restaurantData.summary.name, restaurantData.summary.slug, view);
  const schemaItems = filterAndSortNutritionItems({
    items: restaurantData.items,
    variant: pageCopy.variant,
    filters: emptyFilters,
    sort: nutritionVariantConfig[pageCopy.variant].defaultSort,
  });
  const relatedRestaurantLinks = relatedRestaurants.map((restaurant) => ({
    href: `/nutrition/${restaurant.slug}`,
    label: `${restaurant.name} Nutrition Facts`,
  }));
  const restaurantViewLinks = getRestaurantViewLinks(
    restaurantData.summary.name,
    restaurantData.summary.slug,
    view,
  );
  const pageUrl = absoluteUrl(pageCopy.pathname);
  const suggestedView = view === "low-calorie"
    ? restaurantViewLinks.find((link) => link.href.endsWith("/under-500-calories"))
    : restaurantViewLinks[0];

  return (
    <div className="container">
      <StructuredData data={buildNutritionItemListSchema({ items: schemaItems, pageUrl })} />

      <section className="hero menu-hero">
        <div className="eyebrow">Restaurant nutrition</div>
        <h1>{pageCopy.headline}</h1>
        <p className="page-intro">{pageCopy.intro}</p>
        <div className="hero-actions">
          <TrackedLink
            className="button button-primary"
            href={`/nutrition/${restaurantData.summary.slug}`}
            eventName="nutrition_nav_click"
            eventParams={{
              source_page: `${restaurantData.summary.slug}_${view}`,
              destination_page: "all_items",
            }}
          >
            View all nutrition facts
          </TrackedLink>
          <TrackedLink
            className="button button-secondary"
            href={suggestedView?.href ?? `/nutrition/${restaurantData.summary.slug}`}
            eventName="nutrition_nav_click"
            eventParams={{
              source_page: `${restaurantData.summary.slug}_${view}`,
              destination_page: suggestedView?.href ?? `/nutrition/${restaurantData.summary.slug}`,
            }}
          >
            {view === "low-calorie" ? "See items with 500 calories or less" : "Explore another nutrition view"}
          </TrackedLink>
        </div>

        <p className="menu-stats">{schemaItems.length} of {restaurantData.summary.itemCount} menu items</p>
      </section>

      <Suspense fallback={<NutritionExplorerFallback />}>
        <NutritionExplorer items={restaurantData.items} variant={pageCopy.variant} />
      </Suspense>

      <RelatedNutritionLinks
        title={`More ${restaurantData.summary.name} nutrition views`}
        description="Jump between curated nutrition views for this restaurant and compare the full menu when needed."
        links={restaurantViewLinks}
        sourcePage={`${restaurantData.summary.slug}_${view}_views`}
      />

      <RelatedNutritionLinks
        title="More restaurant nutrition facts"
        description="Keep exploring restaurant guides and compare similar menus side by side."
        links={relatedRestaurantLinks}
        sourcePage={`${restaurantData.summary.slug}_${view}_related_restaurants`}
      />

      <RelatedNutritionLinks
        title="Related tools"
        description="Use these tools to estimate calories, protein, macros, and body fat alongside restaurant menu planning."
        links={nutritionToolLinks}
        sourcePage={`${restaurantData.summary.slug}_${view}_tools`}
      />

      <LogbookCTA context={`${restaurantData.summary.slug}_${view}`} />
      <NutritionDisclaimer />
    </div>
  );
}
