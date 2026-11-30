import type { Draft, Extraction } from "./schema";

export type DealerOption = { id: string; name: string; short_name: string };
export type RepOption = { id: string; customer_id: string; full_name: string; email: string | null };

// Words that don't tell dealers apart
const FILLER = new Set(["the", "co", "inc", "llc", "company", "sporting", "goods", "sports", "center", "store", "team", "and"]);

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !FILLER.has(w));

/** 0 to 1: how many of the shorter name's words appear in the longer one. */
function overlap(a: string, b: string): number {
  const wa = new Set(words(a));
  const wb = new Set(words(b));
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / Math.min(wa.size, wb.size);
}

export function matchDealer(printed: string | null, dealers: DealerOption[]): DealerOption | null {
  if (!printed?.trim()) return null;
  let best: DealerOption | null = null;
  let bestScore = 0;
  for (const d of dealers) {
    const score = Math.max(overlap(printed, d.name), overlap(printed, d.short_name));
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return bestScore >= 0.5 ? best : null;
}

export function matchRep(
  name: string | null,
  email: string | null,
  customerId: string | null,
  reps: RepOption[],
): RepOption | null {
  const pool = customerId ? reps.filter((r) => r.customer_id === customerId) : reps;
  if (email) {
    const byEmail = pool.find((r) => r.email && r.email.toLowerCase() === email.trim().toLowerCase());
    if (byEmail) return byEmail;
  }
  if (!name?.trim()) return null;
  const last = words(name).at(-1);
  const exact = pool.find((r) => r.full_name.toLowerCase() === name.trim().toLowerCase());
  if (exact) return exact;
  const byLast = pool.filter((r) => last && words(r.full_name).at(-1) === last);
  return byLast.length === 1 ? byLast[0]! : null;
}

/** The review form's starting point: what was read, with dealer and rep matched. */
export function draftFromExtraction(x: Extraction, dealers: DealerOption[], reps: RepOption[]): Draft {
  const dealer = matchDealer(x.dealer_name, dealers);
  const rep = matchRep(x.rep_name, x.rep_email, dealer?.id ?? null, reps);
  return {
    customer_id: dealer?.id ?? null,
    contact_id: rep?.id ?? null,
    end_client: x.end_client ?? "",
    dealer_po: x.dealer_po ?? "",
    in_hands_date: /^\d{4}-\d{2}-\d{2}$/.test(x.in_hands_date ?? "") ? x.in_hands_date! : "",
    is_rush: x.is_rush,
    notes: [x.notes, x.ship_to ? `Ship to: ${x.ship_to}` : null].filter(Boolean).join("\n"),
    items: x.items.map((i) => ({
      description: [i.style, i.description].filter(Boolean).join(" "),
      decoration: i.decoration ?? "",
      sizes: i.sizes.filter((s) => s.quantity > 0),
      quantity: i.quantity,
    })),
  };
}
