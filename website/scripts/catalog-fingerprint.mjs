import { createHash } from "node:crypto";
import { appendFile, readFile, writeFile } from "node:fs/promises";

const manifestPath = "public/catalog-fingerprint.json";
const productionManifestUrl = "https://www.elevarefit.com/catalog-fingerprint.json";

export function fingerprintCatalog(nutrition, { exercises, workoutTemplates, workoutTemplateExercises }) {
  const collections = [nutrition, exercises, workoutTemplates, workoutTemplateExercises];
  if (!collections.every(Array.isArray)) {
    throw new Error("Invalid generated catalog data.");
  }

  // Hash the consistently ordered collections without their generation time.
  return createHash("sha256").update(JSON.stringify(collections)).digest("hex");
}

export async function catalogChanged(current, fetchImpl = fetch) {
  const response = await fetchImpl(productionManifestUrl, {
    headers: { "Cache-Control": "no-cache" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`Production catalog fingerprint unavailable (HTTP ${response.status}).`);
  }
  const deployed = await response.json();
  if (typeof deployed?.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(deployed.fingerprint)) {
    throw new Error("Invalid production catalog fingerprint.");
  }
  return current !== deployed.fingerprint;
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const { fingerprint } = JSON.parse(await readFile(manifestPath, "utf8"));
    const changed = await catalogChanged(fingerprint);
    console.log(changed ? "Catalog differs from production." : "Catalog matches production.");
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
    }
  } else {
    const [nutrition, training] = await Promise.all([
      readFile(".generated/nutrition-data.json", "utf8"),
      readFile(".generated/training-data.json", "utf8"),
    ]);
    const fingerprint = fingerprintCatalog(JSON.parse(nutrition), JSON.parse(training));
    await writeFile(manifestPath, JSON.stringify({ fingerprint }));
  }
}
