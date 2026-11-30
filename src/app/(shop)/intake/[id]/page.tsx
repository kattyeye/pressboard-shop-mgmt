import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { requireShop } from "@/lib/dal";
import { timeIn, todayIn } from "@/lib/dates";
import { readerFlags } from "@/lib/intake/checks";
import type { DealerOption, RepOption } from "@/lib/intake/match";
import type { Draft, IntakeRow } from "@/lib/intake/schema";
import { discardIntake, retryIntake } from "../actions";
import { ReviewForm } from "./ReviewForm";

export const maxDuration = 300;

const BLANK: Draft = {
  customer_id: null,
  contact_id: null,
  end_client: "",
  dealer_po: "",
  in_hands_date: "",
  is_rush: false,
  notes: "",
  items: [{ description: "", decoration: "", sizes: [], quantity: 0 }],
};

export default async function IntakeReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { supabase, org, membership } = await requireShop();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const { data } = await supabase
    .from("intake_documents")
    .select("id, source, status, files, customer_id, extraction, draft, error, order_id, created_at, extracted_at, converted_at, order:orders!intake_documents_order_id_fkey(number)")
    .eq("id", id)
    .maybeSingle();
  if (!data) notFound();
  const doc = data as unknown as IntakeRow & { order: { number: number } | null };
  if (doc.status === "converted" && doc.order) redirect(`/orders/${doc.order.number}`);

  const [signed, dealersRes, repsRes] = await Promise.all([
    doc.files.length
      ? supabase.storage.from("intake").createSignedUrls(doc.files.map((f) => f.path), 60 * 60)
      : Promise.resolve({ data: [] as { signedUrl: string }[] }),
    supabase.from("customers").select("id, name, short_name").order("name"),
    supabase.from("contacts").select("id, customer_id, full_name, email").order("full_name"),
  ]);
  const urls = (signed.data ?? []).map((s) => s.signedUrl ?? "");
  const today = todayIn(org.time_zone);
  const title = doc.draft?.end_client || doc.extraction?.end_client || "Work order";

  return (
    <div className="flex flex-col gap-5">
      {doc.status === "reading" && <AutoRefresh />}
      <p className="text-sm font-semibold">
        <Link href="/intake" className="text-brand-text underline">Scan a work order</Link>
        <span className="text-muted"> / {title}</span>
      </p>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[36px] leading-tight font-extrabold sm:text-[44px]">{title}</h1>
          <p className="text-muted">
            {doc.source === "scan" ? "Scanned" : doc.source === "email" ? "From email" : "Uploaded"} {timeIn(doc.created_at, org.time_zone)}
            {" · "}
            {doc.files.length} {doc.files.length === 1 ? "page" : "pages"}
          </p>
        </div>
        {doc.status !== "discarded" && (
          <div className="flex gap-2">
            {(doc.status === "ready" || doc.status === "failed") && (
              <form action={retryIntake}>
                <input type="hidden" name="id" value={doc.id} />
                <button type="submit" className="min-h-11 rounded-xl border border-line bg-white px-4 font-bold">Read it again</button>
              </form>
            )}
            <form action={discardIntake}>
              <input type="hidden" name="id" value={doc.id} />
              <button type="submit" className="min-h-11 rounded-xl border border-line bg-white px-4 font-bold text-warm-text">Discard</button>
            </form>
          </div>
        )}
      </header>

      <div className="flex flex-wrap items-start gap-5">
        <section aria-label="The work order" className="flex min-w-0 flex-[1_1_380px] flex-col gap-3 lg:sticky lg:top-4">
          {doc.files.map((f, i) =>
            f.type === "application/pdf" ? (
              <div key={f.path} className="overflow-hidden rounded-[18px] border border-line bg-white">
                <div className="flex items-center justify-between px-4 py-2.5 text-sm font-bold">
                  Page {i + 1}: {f.name}
                  {urls[i] && <a href={urls[i]} target="_blank" rel="noreferrer" className="text-brand-text underline">Open</a>}
                </div>
                {urls[i] && <iframe src={urls[i]} title={f.name} className="h-[70vh] w-full border-t border-line" />}
              </div>
            ) : (
              <a key={f.path} href={urls[i]} target="_blank" rel="noreferrer" className="overflow-hidden rounded-[18px] border border-line bg-white">
                <span className="block px-4 py-2.5 text-sm font-bold">Page {i + 1}</span>
                {urls[i] && f.type !== "image/heic" && f.type !== "image/heif" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={urls[i]} alt={`Work order, page ${i + 1}`} className="w-full border-t border-line" />
                ) : (
                  <span className="block border-t border-line px-4 py-6 text-muted">Open the photo</span>
                )}
              </a>
            ),
          )}
        </section>

        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-5">
          {doc.status === "reading" && (
            <section className="flex flex-col gap-2 rounded-[18px] border-2 border-ink bg-white px-5 py-6">
              <p className="text-xl font-bold">Reading the work order…</p>
              <p className="text-muted">
                This usually takes under a minute. You can scan the next one meanwhile; it will wait for you under Recent work orders.
              </p>
            </section>
          )}
          {doc.status === "failed" && (
            <section className="flex flex-col gap-3 rounded-[18px] border-2 border-warm bg-white px-5 py-5">
              <p className="text-xl font-bold">Claude couldn’t read this one</p>
              <p className="text-warm-text font-semibold">{doc.error}</p>
              <p className="text-muted">Read it again, or fill in the order by hand below.</p>
            </section>
          )}
          {doc.status === "discarded" && (
            <p className="rounded-[18px] border border-line bg-white px-5 py-5 text-muted">This work order was discarded.</p>
          )}
          {(doc.status === "ready" || doc.status === "failed") && (
            <ReviewForm
              id={doc.id}
              initial={doc.draft ?? BLANK}
              printed={{ dealer: doc.extraction?.dealer_name ?? null, rep: doc.extraction?.rep_name ?? null }}
              flags={doc.extraction?.is_work_order === false
                ? [{ field: "general", message: "This doesn’t look like a work order.", blocking: false }, ...readerFlags(doc.extraction)]
                : readerFlags(doc.extraction)}
              dealers={(dealersRes.data ?? []) as DealerOption[]}
              reps={(repsRes.data ?? []) as RepOption[]}
              isOwner={membership.role === "owner"}
              today={today}
            />
          )}
        </div>
      </div>
    </div>
  );
}
