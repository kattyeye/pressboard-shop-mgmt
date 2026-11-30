"use client";

import { cloneElement, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { Icon } from "@/components/Icon";
import { checkDraft, type Issue } from "@/lib/intake/checks";
import type { DealerOption, RepOption } from "@/lib/intake/match";
import type { Draft, DraftItem } from "@/lib/intake/schema";
import { SIZE_ORDER } from "@/lib/sizes";
import { approveIntake, saveDraft } from "../actions";

type Props = {
  id: string;
  initial: Draft;
  printed: { dealer: string | null; rep: string | null };
  flags: Issue[];
  dealers: DealerOption[];
  reps: RepOption[];
  isOwner: boolean;
  today: string;
};

const sum = (item: DraftItem) => item.sizes.reduce((n, s) => n + (s.quantity || 0), 0);
const rank = (s: string) => {
  const i = SIZE_ORDER.indexOf(s);
  return i === -1 ? SIZE_ORDER.length : i;
};

export function ReviewForm({ id, initial, printed, flags, dealers, reps, isOwner, today }: Props) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [saved, setSaved] = useState<"saved" | "saving" | "failed">("saved");
  const [error, setError] = useState<string | null>(null);
  const [approving, startApprove] = useTransition();
  const first = useRef(true);

  // Save a moment after each change
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved("saving");
    const t = setTimeout(async () => {
      const r = await saveDraft(id, draft).catch(() => ({ ok: false }));
      setSaved(r.ok ? "saved" : "failed");
    }, 700);
    return () => clearTimeout(t);
  }, [id, draft]);

  const issues = useMemo(() => [...checkDraft(draft, today), ...flags], [draft, today, flags]);
  const blocking = issues.filter((i) => i.blocking);
  const at = (field: string) => issues.filter((i) => i.field === field || i.field.startsWith(field + "."));
  const repsHere = reps.filter((r) => r.customer_id === draft.customer_id);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setItem = (i: number, patch: Partial<DraftItem>) =>
    setDraft((d) => ({ ...d, items: d.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) }));

  function approve() {
    setError(null);
    startApprove(async () => {
      const r = await approveIntake(id, draft);
      if (r?.error) setError(r.error);
    });
  }

  const totalPieces = draft.items.reduce((n, i) => n + i.quantity, 0);

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="who-h" className="flex flex-col gap-4 rounded-[18px] border border-line bg-white px-5 py-5">
        <h2 id="who-h" className="text-[22px] font-bold">Who it’s for</h2>
        {at("general").map((i) => (
          <p key={i.message} className="rounded-xl bg-highlight px-3 py-2 text-[15px]">
            <span className="font-bold">The reader noted: </span>
            {i.message}
          </p>
        ))}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Dealer" issues={at("customer_id")} hint={printed.dealer ? `On the form: ${printed.dealer}` : undefined}>
            <select
              value={draft.customer_id ?? ""}
              onChange={(e) => setDraft((d) => ({ ...d, customer_id: e.target.value || null, contact_id: null }))}
              className="min-h-12 w-full rounded-xl border border-line bg-white px-3"
            >
              <option value="">Pick the dealer</option>
              {dealers.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Rep" issues={at("contact_id")} hint={printed.rep ? `On the form: ${printed.rep}` : undefined}>
            <select
              value={draft.contact_id ?? ""}
              onChange={(e) => set("contact_id", e.target.value || null)}
              disabled={!draft.customer_id}
              className="min-h-12 w-full rounded-xl border border-line bg-white px-3 disabled:opacity-60"
            >
              <option value="">{draft.customer_id ? "No rep" : "Pick the dealer first"}</option>
              {repsHere.map((r) => (
                <option key={r.id} value={r.id}>{r.full_name}</option>
              ))}
            </select>
          </Field>
          <Field label="Team or customer" issues={at("end_client")}>
            <input value={draft.end_client} onChange={(e) => set("end_client", e.target.value)} className="min-h-12 w-full rounded-xl border border-line px-3" />
          </Field>
          <Field label="Dealer PO" issues={at("dealer_po")}>
            <input value={draft.dealer_po} onChange={(e) => set("dealer_po", e.target.value)} className="min-h-12 w-full rounded-xl border border-line px-3" />
          </Field>
          <Field label="In-hand date" issues={at("in_hands_date")}>
            <input
              type="date"
              value={draft.in_hands_date}
              onChange={(e) => set("in_hands_date", e.target.value)}
              className="min-h-12 w-full rounded-xl border border-line bg-white px-3"
            />
          </Field>
          <label className="flex min-h-12 items-center gap-3 self-end rounded-xl border border-line px-3 font-bold">
            <input type="checkbox" checked={draft.is_rush} onChange={(e) => set("is_rush", e.target.checked)} className="h-5 w-5 accent-[var(--warm)]" />
            Rush order
          </label>
        </div>
        <Field label="Notes" issues={at("notes")}>
          <textarea
            value={draft.notes}
            onChange={(e) => set("notes", e.target.value)}
            rows={3}
            className="w-full rounded-xl border border-line px-3 py-2.5"
          />
        </Field>
      </section>

      <section aria-labelledby="lines-h" className="flex flex-col gap-4 rounded-[18px] border border-line bg-white px-5 py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="lines-h" className="text-[22px] font-bold">What to make</h2>
          <p className="text-sm text-muted">{totalPieces} pieces in {draft.items.length} {draft.items.length === 1 ? "line" : "lines"}</p>
        </div>
        {at("items").filter((i) => i.field === "items").map((i) => (
          <IssueText key={i.message} issue={i} />
        ))}
        {draft.items.map((item, i) => {
          const total = sum(item);
          const off = item.sizes.length > 0 && total !== item.quantity;
          const present = new Set(item.sizes.map((s) => s.size));
          return (
            <div key={i} className={`flex flex-col gap-3 ${i ? "border-t border-line pt-4" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-extrabold">Line {i + 1}</h3>
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, items: d.items.filter((_, j) => j !== i) }))}
                  className="min-h-10 rounded-lg px-2.5 text-sm font-bold text-warm-text hover:bg-warm-tint"
                >
                  Remove line
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Item" issues={at(`items[${i}].description`)}>
                  <input value={item.description} onChange={(e) => setItem(i, { description: e.target.value })} className="min-h-12 w-full rounded-xl border border-line px-3" />
                </Field>
                <Field label="Decoration" issues={at(`items[${i}].decoration`)}>
                  <input value={item.decoration} onChange={(e) => setItem(i, { decoration: e.target.value })} className="min-h-12 w-full rounded-xl border border-line px-3" />
                </Field>
              </div>

              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1.5 text-sm font-bold">Sizes</legend>
                <div className="flex flex-wrap items-end gap-2">
                  {item.sizes.map((s, j) => (
                    <div key={`${s.size}-${j}`} className="flex w-[76px] flex-col items-stretch rounded-xl border border-line bg-ground">
                      <span className="flex items-center justify-between pt-1 pr-0.5 pl-2 text-[13px] font-bold">
                        {s.size}
                        <button
                          type="button"
                          aria-label={`Remove size ${s.size}`}
                          onClick={() => setItem(i, { sizes: item.sizes.filter((_, k) => k !== j) })}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-hover"
                        >
                          <Icon name="close" size={14} />
                        </button>
                      </span>
                      <input
                        inputMode="numeric"
                        aria-label={`Quantity, size ${s.size}`}
                        value={s.quantity}
                        onChange={(e) => {
                          const n = Number(e.target.value.replace(/\D/g, "")) || 0;
                          setItem(i, { sizes: item.sizes.map((x, k) => (k === j ? { ...x, quantity: n } : x)) });
                        }}
                        className="min-h-11 rounded-b-xl border-t border-line bg-white px-2 text-center text-lg font-extrabold"
                      />
                    </div>
                  ))}
                  <select
                    aria-label="Add a size"
                    value=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      const sizes = [...item.sizes, { size: e.target.value, quantity: 0 }].sort((a, b) => rank(a.size) - rank(b.size));
                      setItem(i, { sizes });
                    }}
                    className="min-h-[68px] rounded-xl border border-dashed border-line bg-white px-2 text-sm font-bold"
                  >
                    <option value="">+ Size</option>
                    {SIZE_ORDER.filter((s) => !present.has(s)).map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
              </fieldset>

              <div className="flex flex-wrap items-end gap-4">
                <Field label="Line total" issues={at(`items[${i}].quantity`).filter((x) => !x.message.includes("sizes add up"))}>
                  <input
                    inputMode="numeric"
                    value={item.quantity}
                    onChange={(e) => setItem(i, { quantity: Number(e.target.value.replace(/\D/g, "")) || 0 })}
                    className={`min-h-12 w-28 rounded-xl border px-3 text-lg font-extrabold ${off ? "border-warm ring-2 ring-warm" : "border-line"}`}
                  />
                </Field>
                <p className={`pb-3 text-[15px] font-semibold ${off ? "text-warm-text" : "text-muted"}`}>
                  {item.sizes.length ? (off ? `Sizes add up to ${total}` : `Sizes add up to ${total} ✓`) : "No sizes"}
                </p>
                {off && (
                  <button
                    type="button"
                    onClick={() => setItem(i, { quantity: total })}
                    className="mb-1 min-h-10 rounded-lg border border-ink px-3 text-sm font-bold"
                  >
                    Use {total}
                  </button>
                )}
              </div>
              {at(`items[${i}]`)
                .filter((x) => x.field === `items[${i}]` || x.field === `items[${i}].sizes`)
                .map((x) => (
                  <IssueText key={x.message} issue={x} />
                ))}
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => setDraft((d) => ({ ...d, items: [...d.items, { description: "", decoration: "", sizes: [], quantity: 0 }] }))}
          className="inline-flex min-h-11 w-fit items-center gap-2 rounded-xl border border-ink px-4 font-bold"
        >
          <Icon name="plus" size={18} />
          Add a line
        </button>
      </section>

      <section aria-labelledby="approve-h" className="sticky bottom-3 flex flex-col gap-3 rounded-[18px] border-2 border-ink bg-white px-5 py-4 shadow-lg">
        <h2 id="approve-h" className="sr-only">Approve</h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="min-w-0 flex-[1_1_240px]">
            <p className="font-bold">
              {blocking.length
                ? `${blocking.length} ${blocking.length === 1 ? "thing" : "things"} to fix before this becomes an order`
                : issues.length
                  ? `Ready. ${issues.length} ${issues.length === 1 ? "note" : "notes"} to look over.`
                  : "Ready to become an order."}
            </p>
            <p className="text-[13px] text-muted" aria-live="polite">
              {saved === "saving" ? "Saving…" : saved === "failed" ? "Couldn’t save. Check your connection." : "Changes saved"}
            </p>
          </div>
          {isOwner ? (
            <button
              type="button"
              onClick={approve}
              disabled={approving || blocking.length > 0}
              className="min-h-12 rounded-xl bg-brand px-5 text-[17px] font-extrabold text-on-brand hover:brightness-95 disabled:opacity-60"
            >
              {approving ? "Creating the order…" : "Create order"}
            </button>
          ) : (
            <p className="text-sm font-semibold">An owner approves this to create the order.</p>
          )}
        </div>
        {blocking.length > 0 && (
          <ul className="flex flex-col gap-1">
            {blocking.map((b) => (
              <li key={b.field + b.message} className="text-sm font-semibold text-warm-text">{b.message}</li>
            ))}
          </ul>
        )}
        {error && <p role="alert" className="font-semibold text-warm-text">{error}</p>}
      </section>
    </div>
  );
}

/** A labeled control. The hint and any issues are linked as its description, not its name. */
function Field({ label, issues, hint, children }: { label: string; issues: Issue[]; hint?: string; children: React.ReactElement }) {
  const id = useId();
  const flagged = issues.length > 0;
  const control = cloneElement(children as React.ReactElement<Record<string, unknown>>, {
    id,
    "aria-describedby": hint || flagged ? `${id}-desc` : undefined,
    "aria-invalid": issues.some((i) => i.blocking) || undefined,
  });
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-bold">{label}</label>
      <span className={flagged ? "rounded-xl ring-2 ring-brand ring-offset-1" : ""}>{control}</span>
      {(hint || flagged) && (
        <span id={`${id}-desc`} className="flex flex-col gap-0.5">
          {hint && <span className="text-[13px] text-muted">{hint}</span>}
          {issues.map((i) => (
            <IssueText key={i.message} issue={i} />
          ))}
        </span>
      )}
    </div>
  );
}

function IssueText({ issue }: { issue: Issue }) {
  return (
    <span className={`text-[13px] font-semibold ${issue.blocking ? "text-warm-text" : "text-ink"}`}>
      {issue.blocking ? "" : "Check: "}
      {issue.message}
    </span>
  );
}
