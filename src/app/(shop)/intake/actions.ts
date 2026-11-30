"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireShop } from "@/lib/dal";
import { todayIn } from "@/lib/dates";
import { checkDraft, corrections } from "@/lib/intake/checks";
import { runExtraction } from "@/lib/intake/extract";
import { draftFromExtraction, type DealerOption, type RepOption } from "@/lib/intake/match";
import { DraftSchema, type Draft, type Extraction, type IntakeFile } from "@/lib/intake/schema";

const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"];
const MAX_PAGES = 12;

/** Reserves a new intake document and the folder its files go in. */
export async function startIntake(source: "scan" | "upload"): Promise<{ id: string; prefix: string }> {
  const { supabase, user, org } = await requireShop();
  const { data, error } = await supabase
    .from("intake_documents")
    .insert({ organization_id: org.id, source: source === "scan" ? "scan" : "upload", created_by: user.id })
    .select("id")
    .single();
  if (error || !data) throw new Error("Couldn’t start a new work order. Refresh and try again.");
  return { id: data.id, prefix: `${org.id}/${data.id}/` };
}

/** Records the uploaded pages and starts reading them in the background. */
export async function submitIntake(id: string, files: IntakeFile[]): Promise<void> {
  const { supabase, org } = await requireShop();
  const prefix = `${org.id}/${id}/`;
  const clean = files.map((f) => ({
    path: String(f.path),
    name: String(f.name).slice(0, 200),
    type: String(f.type),
    size: Number(f.size) || 0,
  }));
  if (clean.length === 0 || clean.length > MAX_PAGES) throw new Error(`Add between 1 and ${MAX_PAGES} pages.`);
  if (clean.some((f) => !f.path.startsWith(prefix) || f.path.includes("..") || !ALLOWED.includes(f.type))) {
    throw new Error("Those files can’t be read. Use photos (JPEG, PNG, HEIC) or PDFs.");
  }

  const { error } = await supabase
    .from("intake_documents")
    .update({ files: clean, status: "reading", error: null })
    .eq("id", id)
    .eq("status", "uploaded");
  if (error) throw new Error("Couldn’t save the pages. Try again.");

  const today = todayIn(org.time_zone);
  after(() => runExtraction(supabase, id, today));
  revalidatePath("/intake");
}

export async function retryIntake(formData: FormData): Promise<void> {
  const { supabase, org } = await requireShop();
  const id = String(formData.get("id") ?? "");
  const { data } = await supabase
    .from("intake_documents")
    .update({ status: "reading", error: null })
    .eq("id", id)
    .in("status", ["failed", "ready"])
    .select("id");
  if (!data?.length) return;
  const today = todayIn(org.time_zone);
  after(() => runExtraction(supabase, id, today));
  revalidatePath(`/intake/${id}`);
  revalidatePath("/intake");
}

export async function discardIntake(formData: FormData): Promise<void> {
  const { supabase } = await requireShop();
  const id = String(formData.get("id") ?? "");
  await supabase.from("intake_documents").update({ status: "discarded" }).eq("id", id).neq("status", "converted");
  revalidatePath("/intake");
  redirect("/intake");
}

/** Saves the review form as the person edits it, so nothing is lost. */
export async function saveDraft(id: string, draft: Draft): Promise<{ ok: boolean }> {
  const { supabase } = await requireShop();
  const parsed = DraftSchema.safeParse(draft);
  if (!parsed.success) return { ok: false };
  const { error } = await supabase
    .from("intake_documents")
    .update({ draft: parsed.data, customer_id: parsed.data.customer_id })
    .eq("id", id)
    .in("status", ["ready", "failed"]);
  return { ok: !error };
}

export type ApproveResult = { error: string } | undefined;

/** Owner only: checks the form, creates the order and opens it. */
export async function approveIntake(id: string, draft: Draft): Promise<ApproveResult> {
  const { supabase, org, membership } = await requireShop();
  if (membership.role !== "owner") return { error: "Only an owner can create orders. Ask an owner to approve it." };

  const parsed = DraftSchema.safeParse(draft);
  if (!parsed.success) return { error: "Some fields aren’t filled in correctly." };
  const final = parsed.data;
  const blocking = checkDraft(final, todayIn(org.time_zone)).filter((i) => i.blocking);
  if (blocking.length) return { error: blocking[0]!.message };

  const [{ data: doc }, { data: dealers }, { data: reps }] = await Promise.all([
    supabase.from("intake_documents").select("extraction, status").eq("id", id).single(),
    supabase.from("customers").select("id, name, short_name"),
    supabase.from("contacts").select("id, customer_id, full_name, email"),
  ]);
  if (!doc || !["ready", "failed"].includes(doc.status)) return { error: "This work order can’t be approved now." };
  const read = doc.extraction
    ? draftFromExtraction(doc.extraction as Extraction, (dealers ?? []) as DealerOption[], (reps ?? []) as RepOption[])
    : final;

  const order = {
    customer_id: final.customer_id,
    contact_id: final.contact_id,
    end_client: final.end_client,
    dealer_po: final.dealer_po,
    in_hands_date: final.in_hands_date || null,
    is_rush: final.is_rush,
    notes: final.notes,
    items: final.items.map((i) => ({
      description: i.description,
      decoration: i.decoration,
      sizes: Object.fromEntries(i.sizes.filter((s) => s.quantity > 0).map((s) => [s.size.trim(), s.quantity])),
      quantity: i.quantity,
    })),
  };
  const { data: number, error } = await supabase.rpc("create_order_from_intake", {
    p_intake: id,
    p_order: order,
    p_corrections: corrections(read, final),
  });
  if (error || !number) return { error: error?.message ?? "Couldn’t create the order. Try again." };

  revalidatePath("/intake");
  revalidatePath("/today");
  revalidatePath("/orders");
  redirect(`/orders/${number}`);
}
