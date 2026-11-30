import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { requireShop } from "@/lib/dal";
import { timeIn } from "@/lib/dates";
import type { IntakeRow } from "@/lib/intake/schema";
import { IntakeCapture } from "./IntakeCapture";

// Reading a work order runs after the response (see actions.ts); give it room.
export const maxDuration = 300;

type Row = Pick<IntakeRow, "id" | "source" | "status" | "files" | "draft" | "extraction" | "error" | "created_at"> & {
  customer: { short_name: string } | null;
  order: { number: number } | null;
};

const CHIP: Record<string, { text: string; look: string }> = {
  reading: { text: "Reading…", look: "bg-brand-tint text-brand-text" },
  ready: { text: "Ready to check", look: "bg-highlight text-ink" },
  failed: { text: "Couldn’t read", look: "bg-warm-tint text-warm-text" },
  converted: { text: "Order created", look: "bg-hover text-ink" },
};

export default async function IntakePage() {
  const { supabase, org } = await requireShop();
  const { data } = await supabase
    .from("intake_documents")
    .select(
      "id, source, status, files, draft, extraction, error, created_at, customer:customers(short_name), order:orders!intake_documents_order_id_fkey(number)",
    )
    .in("status", ["reading", "ready", "failed", "converted"])
    .order("created_at", { ascending: false })
    .limit(40);
  const rows = (data ?? []) as unknown as Row[];
  const waiting = rows.filter((r) => r.status === "ready").length;

  return (
    <div className="flex max-w-[880px] flex-col gap-6">
      {rows.some((r) => r.status === "reading") && <AutoRefresh />}
      <header>
        <h1 className="text-[44px] leading-none font-extrabold sm:text-[48px]">Scan a work order</h1>
        <p className="mt-2 max-w-[62ch] text-[17px] text-muted">
          Claude reads the work order and fills in the order. You check it, fix anything it got wrong, and approve. Nothing
          becomes an order until you do.
        </p>
      </header>

      <IntakeCapture />

      <section aria-labelledby="queue-h" className="flex flex-col gap-3">
        <h2 id="queue-h" className="text-[22px] font-bold">
          Recent work orders
          {waiting > 0 && <span className="font-semibold text-muted"> · {waiting} to check</span>}
        </h2>
        {rows.length === 0 ? (
          <p className="rounded-[18px] border border-line bg-white px-5 py-6 text-muted">
            Nothing scanned yet. Work orders you scan or upload show up here.
          </p>
        ) : (
          <ul className="overflow-hidden rounded-[18px] border border-line bg-white">
            {rows.map((r) => {
              const title = r.draft?.end_client || r.extraction?.end_client || "Work order";
              const pieces = (r.draft?.items ?? []).reduce((n, i) => n + i.quantity, 0);
              const chip = CHIP[r.status] ?? CHIP.reading!;
              const href = r.status === "converted" && r.order ? `/orders/${r.order.number}` : `/intake/${r.id}`;
              return (
                <li key={r.id} className="border-t border-line first:border-t-0">
                  <Link href={href} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-5 py-3.5 hover:bg-ground">
                    <span className="min-w-0 flex-[1_1_260px]">
                      <span className="block truncate font-bold">{title}</span>
                      <span className="block text-[13px] text-muted">
                        {[
                          r.customer?.short_name,
                          pieces ? `${pieces} pcs` : null,
                          `${r.files.length} ${r.files.length === 1 ? "page" : "pages"}`,
                          r.source === "scan" ? "Scanned" : r.source === "email" ? "From email" : "Uploaded",
                          timeIn(r.created_at, org.time_zone),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {r.status === "failed" && r.error && (
                        <span className="mt-0.5 block text-[13px] font-semibold text-warm-text">{r.error}</span>
                      )}
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[13px] font-bold whitespace-nowrap ${chip.look}`}>
                      {r.status === "converted" && r.order ? `Order ${r.order.number}` : chip.text}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
