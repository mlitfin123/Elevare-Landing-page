import assert from "node:assert/strict";
import test from "node:test";
import {
  applyNutritionVariant,
  buildRestaurantSummaries,
  filterAndSortNutritionItems,
  getFastFoodItems,
  getNutritionTags,
  getProteinPerCalorie,
  isSupplementalNutritionItem,
  nutritionVariantConfig,
  isNutritionVariant,
  searchNutritionItems,
  searchRestaurants,
  slugifyRestaurantName,
  sortNutritionItems,
  type NutritionProduct,
} from "../lib/nutrition-data.ts";

const sampleItems: NutritionProduct[] = [
  {
    id: "1",
    restaurantName: "Chipotle",
    productName: "Chicken Bowl",
    category: "Bowls",
    calories: 510,
    proteinG: 40,
    carbsG: 45,
    fatG: 18,
    fiberG: 7,
    sugarG: 4,
    sodiumMg: 920,
    servingDescription: "1 bowl",
    servingSizeValue: 1,
    servingSizeUnit: "bowl",
    gramsPerServing: 420,
    brandName: null,
    sourceUrl: null,
    updatedAt: "2026-06-10T00:00:00.000Z",
  },
  {
    id: "2",
    restaurantName: "Chipotle",
    productName: "Chicken Salad",
    category: "Salads",
    calories: 420,
    proteinG: 38,
    carbsG: 18,
    fatG: 20,
    fiberG: 8,
    sugarG: 3,
    sodiumMg: 810,
    servingDescription: "1 salad",
    servingSizeValue: 1,
    servingSizeUnit: "salad",
    gramsPerServing: 380,
    brandName: null,
    sourceUrl: null,
    updatedAt: "2026-06-10T00:00:00.000Z",
  },
  {
    id: "3",
    restaurantName: "Starbucks",
    productName: "Egg White Bites",
    category: "Breakfast",
    calories: 170,
    proteinG: 13,
    carbsG: 11,
    fatG: 7,
    fiberG: 0,
    sugarG: 2,
    sodiumMg: 470,
    servingDescription: "2 bites",
    servingSizeValue: 2,
    servingSizeUnit: "bites",
    gramsPerServing: 130,
    brandName: null,
    sourceUrl: null,
    updatedAt: "2026-06-10T00:00:00.000Z",
  },
  {
    id: "4",
    restaurantName: "Local Bistro",
    productName: "Steak Plate",
    category: "Entrees",
    calories: 650,
    proteinG: 42,
    carbsG: 24,
    fatG: 32,
    fiberG: 3,
    sugarG: 2,
    sodiumMg: 1100,
    servingDescription: "1 plate",
    servingSizeValue: 1,
    servingSizeUnit: "plate",
    gramsPerServing: 460,
    brandName: null,
    sourceUrl: null,
    updatedAt: "2026-06-10T00:00:00.000Z",
  },
  {
    id: "5",
    restaurantName: "Starbucks",
    productName: "Cold Brew Coffee",
    category: "Medium Drinks",
    calories: 5,
    proteinG: 0,
    carbsG: 0,
    fatG: 0,
    fiberG: 0,
    sugarG: 0,
    sodiumMg: 10,
    servingDescription: "1 drink",
    servingSizeValue: 1,
    servingSizeUnit: "drink",
    gramsPerServing: 473,
    brandName: null,
    sourceUrl: null,
    updatedAt: "2026-06-10T00:00:00.000Z",
  },
];

test("slug generation and variant guards work for nutrition routes", () => {
  assert.equal(slugifyRestaurantName("McDonald's"), "mcdonalds");
  assert.equal(isNutritionVariant("high-protein"), true);
  assert.equal(isNutritionVariant("unknown-view"), false);
});

test("restaurant and item search are case-insensitive", () => {
  const restaurants = buildRestaurantSummaries(sampleItems);

  assert.equal(searchRestaurants(restaurants, "chip").length, 1);
  assert.equal(searchNutritionItems(sampleItems, "egg white").length, 1);
  assert.equal(searchNutritionItems(sampleItems, "salads").length, 1);
});

test("protein per calorie and dynamic tags are calculated correctly", () => {
  assert.equal(getProteinPerCalorie(sampleItems[1]), 0.0905);
  assert.deepEqual(getNutritionTags(sampleItems[1]), ["High Protein", "Low Calorie", "Low Carb"]);
  assert.deepEqual(getNutritionTags(sampleItems[2]), [
    "Low Calorie",
    "Very Low Calorie",
    "Low Carb",
    "Low Fat",
  ]);
});

test("supplemental nutrition items are classified correctly", () => {
  assert.equal(isSupplementalNutritionItem(sampleItems[4]), true);
  assert.equal(isSupplementalNutritionItem(sampleItems[0]), false);
  assert.equal(isSupplementalNutritionItem(sampleItems[3]), false);
  assert.equal(
    isSupplementalNutritionItem({
      ...sampleItems[2],
      category: "Kids Menu",
      productName: "Kids Chocolate Milk",
    }),
    true,
  );
  assert.equal(
    isSupplementalNutritionItem({
      ...sampleItems[2],
      category: "Other",
      productName: "Mayonnaise 1 oz",
    }),
    true,
  );
});

test("variant filtering and sorting return the expected menu items", () => {
  assert.equal(applyNutritionVariant(sampleItems, "under-500-calories").length, 3);
  assert.equal(
    sortNutritionItems(sampleItems, "highest-protein-per-calorie")[0]?.productName,
    "Chicken Salad",
  );
});

test("low calorie ranks all known values while the 500 calorie view includes the boundary", () => {
  const items = [501, 500, 250, null].map((calories) => ({ ...sampleItems[0], calories }));
  const caloriesFor = (variant: "low-calorie" | "under-500-calories") =>
    sortNutritionItems(applyNutritionVariant(items, variant), nutritionVariantConfig[variant].defaultSort)
      .map((item) => item.calories);
  assert.deepEqual(caloriesFor("low-calorie"), [250, 500, 501]);
  assert.deepEqual(caloriesFor("under-500-calories"), [250, 500]);
});

test("combined nutrition filters narrow items as expected", () => {
  const filtered = filterAndSortNutritionItems({
    items: sampleItems,
    variant: "all",
    filters: {
      search: "chicken",
      maxCalories: "500",
      minProtein: "30",
      maxCarbs: "20",
      maxFat: "25",
      category: "Salads",
      hideExtras: true,
    },
    sort: "highest-protein",
  });

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.productName, "Chicken Salad");
});

test("fast food filtering keeps allowlisted restaurant items only", () => {
  const fastFoodItems = getFastFoodItems(sampleItems);

  assert.equal(fastFoodItems.length, 4);
  assert.equal(fastFoodItems.some((item) => item.restaurantName === "Local Bistro"), false);
});

test("hideExtras removes drinks and add-ons from filtered nutrition lists", () => {
  const filtered = filterAndSortNutritionItems({
    items: sampleItems,
    variant: "all",
    filters: {
      search: "",
      maxCalories: "",
      minProtein: "",
      maxCarbs: "",
      maxFat: "",
      category: "",
      hideExtras: true,
    },
    sort: "lowest-calories",
  });

  assert.equal(filtered.some((item) => item.productName === "Cold Brew Coffee"), false);
});
