/**
 * Run the item validator over all items (spec §7.3).
 *
 *   npm run validate:items                 # the seed JSON files in content/seed
 *   npm run validate:items -- a.json b.json
 *   npm run validate:items -- --db         # every item in Supabase (needs service-role env vars)
 *
 * Exits with code 1 if any problem is found.
 */
import "./lib/env";
import { createClient } from "@supabase/supabase-js";
import { formatIssues, validateItems, type ItemForValidation } from "../src/lib/content/validate";
import { loadSeeds } from "./lib/seed-loader";

const args = process.argv.slice(2);

async function fromDb(): Promise<ItemForValidation[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  const db = createClient(url, key, { auth: { persistSession: false } });
  const rows: ItemForValidation[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await db
      .from("items")
      .select("id, legacy_id, area_id, question, choices, answer_index, why_correct, why_wrong, tip")
      .neq("status", "retired")
      .order("id")
      .range(from, from + page - 1);
    if (error) throw new Error(error.message);
    rows.push(...data.map((r) => ({ ...r, ref: r.legacy_id ?? r.id })));
    if (data.length < page) break;
  }
  return rows;
}

const items = args.includes("--db") ? await fromDb() : loadSeeds(args.filter((a) => !a.startsWith("--"))).flatMap((s) => s.items);
const issues = validateItems(items);
if (issues.length) {
  console.error(`${issues.length} problem(s) in ${items.length} items:\n${formatIssues(issues)}`);
  process.exit(1);
}
console.log(`All ${items.length} items are valid.`);
