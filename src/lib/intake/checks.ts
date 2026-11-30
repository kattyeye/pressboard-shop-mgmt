import type { Draft, Extraction } from "./schema";

export type Issue = { field: string; message: string; blocking: boolean };

const sum = (sizes: { quantity: number }[]) => sizes.reduce((n, s) => n + (s.quantity || 0), 0);

/**
 * Checks the review form before an order is created. Blocking issues stop
 * the order; the rest are shown so the person looks twice. Wrong quantities
 * are the costly mistake, so size totals are always checked against the line.
 */
export function checkDraft(d: Draft, today: string): Issue[] {
  const out: Issue[] = [];
  if (!d.customer_id) out.push({ field: "customer_id", message: "Pick the dealer.", blocking: true });
  if (!d.contact_id) out.push({ field: "contact_id", message: "No rep picked. The rep won’t see this order.", blocking: false });
  if (!d.end_client.trim()) out.push({ field: "end_client", message: "Add the team or customer.", blocking: false });
  if (!d.dealer_po.trim()) out.push({ field: "dealer_po", message: "No PO number.", blocking: false });
  if (!d.in_hands_date) out.push({ field: "in_hands_date", message: "No in-hand date.", blocking: false });
  else if (d.in_hands_date < today) out.push({ field: "in_hands_date", message: "The in-hand date has passed.", blocking: false });
  if (d.items.length === 0) out.push({ field: "items", message: "Add at least one line item.", blocking: true });

  d.items.forEach((item, i) => {
    const path = `items[${i}]`;
    if (!item.description.trim()) out.push({ field: `${path}.description`, message: `Line ${i + 1}: describe the item.`, blocking: true });
    if (item.quantity <= 0) out.push({ field: `${path}.quantity`, message: `Line ${i + 1}: quantity is 0.`, blocking: true });
    const total = sum(item.sizes);
    if (item.sizes.length && total !== item.quantity) {
      out.push({
        field: `${path}.quantity`,
        message: `Line ${i + 1}: sizes add up to ${total}, but the line says ${item.quantity}.`,
        blocking: true,
      });
    }
    const seen = new Set<string>();
    for (const s of item.sizes) {
      const key = s.size.trim().toUpperCase();
      if (!key) out.push({ field: `${path}.sizes`, message: `Line ${i + 1}: a size has no label.`, blocking: true });
      else if (seen.has(key)) out.push({ field: `${path}.sizes`, message: `Line ${i + 1}: ${s.size} is listed twice.`, blocking: true });
      seen.add(key);
    }
  });
  return out;
}

/** The reader's own doubts, shown next to the fields they belong to. */
export function readerFlags(x: Extraction | null): Issue[] {
  const items = x?.items.length ?? 0;
  return (x?.flags ?? []).map((f) => ({ field: flagField(f.field, items), message: f.reason, blocking: false }));
}

/** Fields the person changed from what was read, for per-dealer examples. */
export function corrections(read: Draft, final: Draft): { field: string; extracted: unknown; corrected: unknown }[] {
  const out: { field: string; extracted: unknown; corrected: unknown }[] = [];
  for (const key of ["end_client", "dealer_po", "in_hands_date", "is_rush"] as const) {
    if (read[key] !== final[key]) out.push({ field: key, extracted: read[key], corrected: final[key] });
  }
  if (read.customer_id !== final.customer_id) out.push({ field: "dealer", extracted: read.customer_id, corrected: final.customer_id });
  if (read.contact_id !== final.contact_id) out.push({ field: "rep", extracted: read.contact_id, corrected: final.contact_id });
  const n = Math.max(read.items.length, final.items.length);
  for (let i = 0; i < n; i++) {
    const a = read.items[i];
    const b = final.items[i];
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: `items[${i}]`, extracted: a ?? null, corrected: b ?? null });
  }
  return out;
}

/** Points the reader's flags at the review form's fields; anything else is a general note. */
export function flagField(path: string, itemCount: number): string {
  const p = path.trim();
  if (/^(end_client|dealer_po|in_hands_date)$/.test(p)) return p;
  if (/^dealer/.test(p)) return "customer_id";
  if (/^rep/.test(p)) return "contact_id";
  if (/^ship_to|^notes/.test(p)) return "notes";
  if (/^is_rush/.test(p)) return "general";
  const m = /^items\[(\d+)\](?:\.(\w+))?/.exec(p);
  if (m && Number(m[1]) < itemCount) {
    const sub = m[2];
    if (sub === "style" || sub === "description") return `items[${m[1]}].description`;
    if (sub === "decoration") return `items[${m[1]}].decoration`;
    if (sub === "quantity") return `items[${m[1]}].quantity`;
    if (sub === "sizes") return `items[${m[1]}].sizes`;
    return `items[${m[1]}]`;
  }
  return "general";
}
