import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mapSeedFile, type MappedSeed, type SeedFile } from "../../src/lib/content/seed-format";

export const DEFAULT_SEED_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../content/seed");

/** Loads seed files. The area comes from the file's "area" field, or else its name (major-math.json → major-math). */
export function loadSeeds(paths: string[]): MappedSeed[] {
  const files = paths.length
    ? paths
    : readdirSync(DEFAULT_SEED_DIR)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => join(DEFAULT_SEED_DIR, f));
  return files.map((p) => {
    const raw = JSON.parse(readFileSync(p, "utf8")) as SeedFile;
    return mapSeedFile(raw, raw.area ? undefined : basename(p, ".json"));
  });
}
