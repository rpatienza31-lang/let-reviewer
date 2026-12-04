import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mapSeedFile, type FreeSample, type MappedSeed, type SeedFile } from "../../src/lib/content/seed-format";

const CONTENT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../content");
export const DEFAULT_SEED_DIR = resolve(CONTENT_DIR, "seed");
const FREE_SAMPLE_FILE = resolve(CONTENT_DIR, "free-sample.json");

/** Loads seed files. The area comes from the file's "area" field, or else its name (major-math.json → major-math). */
export function loadSeeds(paths: string[]): MappedSeed[] {
  const files = paths.length
    ? paths
    : readdirSync(DEFAULT_SEED_DIR)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => join(DEFAULT_SEED_DIR, f));
  const free: FreeSample = existsSync(FREE_SAMPLE_FILE) ? JSON.parse(readFileSync(FREE_SAMPLE_FILE, "utf8")) : {};
  const seeds = files.map((p) => {
    const raw = JSON.parse(readFileSync(p, "utf8")) as SeedFile;
    return mapSeedFile(raw, raw.area ? undefined : basename(p, ".json"), free);
  });
  // Catch typos in free-sample.json (only when loading the full default set).
  if (!paths.length) {
    const itemIds = new Set(seeds.flatMap((s) => s.items.map((i) => i.legacy_id)));
    const lessonIds = new Set(seeds.flatMap((s) => s.lessons.map((l) => l.legacy_id)));
    const missing = [...(free.items ?? []).filter((id) => !itemIds.has(id)), ...(free.lessons ?? []).filter((id) => !lessonIds.has(id))];
    if (missing.length) throw new Error(`free-sample.json lists unknown ids: ${missing.join(", ")}`);
  }
  return seeds;
}
