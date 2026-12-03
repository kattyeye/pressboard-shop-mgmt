// Accuracy check for the work order reader. Reads every rendered work order
// in scripts/work-orders/out with Claude and compares it with the answer.
// Quantities and sizes matter most: every miss there is listed, with whether
// the review screen would have caught it before it became an order.
//
//   node scripts/work-orders/render.mjs
//   npx tsx --conditions=react-server scripts/work-orders/eval.mts
//
// Needs ANTHROPIC_API_KEY (or CLAUDE_API_KEY). Each work order is one Claude request (a few cents).
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { checkDraft, readerFlags } from "../../src/lib/intake/checks";
import { anthropicApiKey, readWorkOrder, shopSection, type Page } from "../../src/lib/intake/extract";
import { draftFromExtraction, matchDealer, type DealerOption } from "../../src/lib/intake/match";

const OUT = path.join(process.cwd(), "scripts/work-orders/out");
const TODAY = "2026-11-30"; // the fixtures' undated in-hand dates assume this
const DEALERS: DealerOption[] = [
  { id: "ft", name: "First Team Sports Center", short_name: "First Team" },
  { id: "bk", name: "Baker's Sporting Goods", short_name: "Baker's" },
  { id: "jl", name: "Johnson-Lambe Co.", short_name: "Johnson-Lambe" },
  { id: "mw", name: "Midwest Sporting Goods", short_name: "Midwest" },
];
// Per million tokens, claude-opus-5-5
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

type Expected = {
  dealer: string;
  dealer_po: string;
  rep_name: string;
  end_client: string;
  in_hands_date: string;
  is_rush: boolean;
  items: { description: string; sizes: Record<string, number>; quantity: number; sizes_total: number }[];
};

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

if (!anthropicApiKey()) {
  console.error("Neither ANTHROPIC_API_KEY nor CLAUDE_API_KEY is set. Add it to the environment and run again.");
  process.exit(1);
}
if (!existsSync(OUT)) {
  console.error("No rendered work orders. Run: node scripts/work-orders/render.mjs");
  process.exit(1);
}

let fields = 0;
let right = 0;
let cost = 0;
const qtyMisses: string[] = [];
const otherMisses: string[] = [];

for (const id of readdirSync(OUT).sort()) {
  const dir = path.join(OUT, id);
  const expected = JSON.parse(readFileSync(path.join(dir, "expected.json"), "utf8")) as Expected;
  const pages: Page[] = readdirSync(dir)
    .filter((f) => f.startsWith("page-"))
    .sort()
    .map((f) => ({ data: readFileSync(path.join(dir, f)), type: f.endsWith(".pdf") ? "application/pdf" : "image/jpeg" }));

  const started = Date.now();
  const { extraction: x, usage } = await readWorkOrder(pages, shopSection(DEALERS, []), TODAY);
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const u = usage as { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
  cost +=
    (u.input_tokens * PRICE.input +
      u.output_tokens * PRICE.output +
      (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite) /
    1e6;

  const score = (label: string, ok: boolean, got: unknown, want: unknown) => {
    fields++;
    if (ok) right++;
    else otherMisses.push(`${id}: ${label} read ${JSON.stringify(got)}, should be ${JSON.stringify(want)}`);
  };
  score("dealer", matchDealer(x.dealer_name, DEALERS)?.name === matchDealer(expected.dealer, DEALERS)?.name, x.dealer_name, expected.dealer);
  score("PO", norm(x.dealer_po) === norm(expected.dealer_po), x.dealer_po, expected.dealer_po);
  score("rep", norm(x.rep_name) === norm(expected.rep_name), x.rep_name, expected.rep_name);
  score("team", norm(x.end_client) === norm(expected.end_client), x.end_client, expected.end_client);
  score("in-hand date", x.in_hands_date === expected.in_hands_date, x.in_hands_date, expected.in_hands_date);
  score("rush", x.is_rush === expected.is_rush, x.is_rush, expected.is_rush);
  score("number of lines", x.items.length === expected.items.length, x.items.length, expected.items.length);

  // What the review screen would show for this reading
  const draft = draftFromExtraction(x, DEALERS, []);
  const issues = [...checkDraft(draft, TODAY), ...readerFlags(x)];

  expected.items.forEach((want, i) => {
    const got = x.items[i];
    const sizes = Object.fromEntries((got?.sizes ?? []).map((s) => [s.size, s.quantity]));
    const caught = issues.some((iss) => iss.field.startsWith(`items[${i}]`));
    const flag = caught ? "caught in review" : "NOT CAUGHT";
    fields++;
    if (got?.quantity === want.quantity) right++;
    else qtyMisses.push(`${id} line ${i + 1}: total read ${got?.quantity}, written ${want.quantity} (${flag})`);
    for (const [size, qty] of Object.entries(want.sizes)) {
      fields++;
      if (sizes[size] === qty) right++;
      else qtyMisses.push(`${id} line ${i + 1}: ${size} read ${sizes[size] ?? "nothing"}, should be ${qty} (${flag})`);
    }
    for (const size of Object.keys(sizes)) {
      if (!(size in want.sizes)) qtyMisses.push(`${id} line ${i + 1}: extra size ${size}=${sizes[size]} (${flag})`);
    }
    if (want.quantity !== want.sizes_total) {
      const blocked = checkDraft(draft, TODAY).some((iss) => iss.blocking && iss.field === `items[${i}].quantity`);
      console.log(`  ${id} line ${i + 1}: the form's total (${want.quantity}) doesn't match its sizes (${want.sizes_total}); review ${blocked ? "blocks it" : "DOES NOT block it"}`);
    }
  });
  console.log(`read ${id} in ${secs}s, ${x.flags.length} flag(s)`);
}

console.log(`\nFields right: ${right} of ${fields} (${((100 * right) / fields).toFixed(1)}%)`);
console.log(`Quantity and size misses: ${qtyMisses.length}`);
qtyMisses.forEach((m) => console.log("  " + m));
console.log(`Other misses: ${otherMisses.length}`);
otherMisses.forEach((m) => console.log("  " + m));
console.log(`Cost of this run: about $${cost.toFixed(3)}`);
process.exit(qtyMisses.some((m) => m.includes("NOT CAUGHT")) ? 1 : 0);
