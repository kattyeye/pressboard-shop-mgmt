import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { draftFromExtraction, type DealerOption, type RepOption } from "./match";
import { ExtractionSchema, type Extraction, type IntakeFile } from "./schema";

export const READER_MODEL = "claude-opus-5-5";

// Stable instructions first so the prompt prefix caches across work orders.
const INSTRUCTIONS = `You read work orders that sporting goods dealers send to a contract decorator: a shop that prints and presses team apparel (screen print, vinyl, DTF, embroidery). What you read becomes an order in the shop's system after a person checks it.

How to read:
- Copy what is on the form. Do not guess or fill in values that are not there; use null.
- Quantities matter most. A wrong number means printing the wrong shirts. Read every size cell on its own. Give each line's total exactly as written, even if the sizes do not add up to it; the shop checks that.
- One item per garment line on the form.
- In-hand date: the date the team needs the order. If the form gives no year, use the next such date after today.
- Photos may be tilted, folded or taken page by page. Treat all pages as one work order.
- List every value you are unsure of in flags, with a short reason a person can act on.`;

type Hint = { customer_id: string | null; field: string; extracted: unknown; corrected: unknown };

/** The dealers this shop works with, and what reviewers have corrected on each one's forms. */
export function shopSection(dealers: DealerOption[], hints: Hint[]): string {
  const lines = ["Dealers this shop works with (use the name as printed on the form):"];
  for (const d of dealers) lines.push(`- ${d.name} (${d.short_name})`);
  const scalar = hints.filter((h) => typeof h.corrected === "string" && typeof h.extracted === "string");
  if (scalar.length) {
    lines.push("", "Corrections reviewers made to earlier readings. Read these dealers' forms with them in mind:");
    for (const d of dealers) {
      const mine = scalar.filter((h) => h.customer_id === d.id).slice(0, 15);
      for (const h of mine) lines.push(`- ${d.short_name}, ${h.field}: read "${h.extracted}", correct was "${h.corrected}"`);
    }
  }
  return lines.join("\n");
}

export type Page = { data: Buffer; type: string };

async function loadPages(supabase: SupabaseClient, files: IntakeFile[]): Promise<Page[]> {
  return Promise.all(
    files.map(async (f) => {
      const { data, error } = await supabase.storage.from("intake").download(f.path);
      if (error || !data) throw new ReaderError(`Couldn’t open ${f.name}. Try uploading it again.`);
      let buf = Buffer.from(await data.arrayBuffer());
      let type = f.type;
      // iPhone photos can arrive as HEIC, which Claude doesn't take
      if (type === "image/heic" || type === "image/heif") {
        const { default: convert } = await import("heic-convert");
        buf = Buffer.from(await convert({ buffer: buf, format: "JPEG", quality: 0.85 }));
        type = "image/jpeg";
      }
      return { data: buf, type };
    }),
  );
}

export class ReaderError extends Error {}

/** ANTHROPIC_API_KEY on Vercel; CLAUDE_API_KEY in Claude Code cloud sessions. */
export function anthropicApiKey(): string | undefined {
  return process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY || undefined;
}

export async function readWorkOrder(pages: Page[], system: string, today: string) {
  const apiKey = anthropicApiKey();
  if (!apiKey) {
    throw new ReaderError("The work order reader isn’t switched on yet: the Anthropic API key is missing.");
  }
  const client = new Anthropic({ apiKey });
  const content: Anthropic.Beta.BetaContentBlockParam[] = pages.map((p) =>
    p.type === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: p.data.toString("base64") } }
      : {
          type: "image",
          source: {
            type: "base64",
            media_type: p.type as "image/jpeg" | "image/png" | "image/webp",
            data: p.data.toString("base64"),
          },
        },
  );
  content.push({ type: "text", text: `Today is ${today}. Read this work order.` });

  try {
    const response = await client.beta.messages.parse({
      model: READER_MODEL,
      max_tokens: 16000,
      // If the request is declined, Anthropic retries it on a fallback model
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [
        { type: "text", text: INSTRUCTIONS },
        { type: "text", text: system, cache_control: { type: "ephemeral" } },
      ],
      messages: [{ role: "user", content }],
      output_config: { effort: "high", format: betaZodOutputFormat(ExtractionSchema) },
    });
    if (response.stop_reason === "refusal") throw new ReaderError("Claude couldn’t read this document. Enter it by hand.");
    if (response.stop_reason === "max_tokens") throw new ReaderError("This work order is too long to read in one go.");
    if (!response.parsed_output) throw new ReaderError("The reading came back incomplete. Try again.");
    return { extraction: response.parsed_output as Extraction, model: response.model, usage: response.usage };
  } catch (e) {
    if (e instanceof ReaderError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new ReaderError("The Anthropic API key was rejected.");
    if (e instanceof Anthropic.RateLimitError) throw new ReaderError("Too many work orders at once. Try again in a minute.");
    if (e instanceof Anthropic.BadRequestError) throw new ReaderError(`Claude couldn’t take these files: ${e.message}`);
    if (e instanceof Anthropic.APIConnectionError) throw new ReaderError("Couldn’t reach Claude. Try again.");
    if (e instanceof Anthropic.APIError) throw new ReaderError(`Claude had a problem (${e.status}). Try again.`);
    throw e;
  }
}

/**
 * Reads one intake document and saves the result for review. Runs with the
 * signed-in person's database access, so row level security still applies.
 */
export async function runExtraction(supabase: SupabaseClient, intakeId: string, today: string): Promise<void> {
  const { data: doc } = await supabase
    .from("intake_documents")
    .select("id, organization_id, files")
    .eq("id", intakeId)
    .single();
  if (!doc) return;

  try {
    const [pages, dealersRes, repsRes, hintsRes] = await Promise.all([
      loadPages(supabase, doc.files as IntakeFile[]),
      supabase.from("customers").select("id, name, short_name").order("name"),
      supabase.from("contacts").select("id, customer_id, full_name, email").order("full_name"),
      supabase
        .from("extraction_corrections")
        .select("customer_id, field, extracted, corrected")
        .order("created_at", { ascending: false })
        .limit(200),
    ]);
    const dealers = (dealersRes.data ?? []) as DealerOption[];
    const reps = (repsRes.data ?? []) as RepOption[];
    const result = await readWorkOrder(pages, shopSection(dealers, (hintsRes.data ?? []) as Hint[]), today);
    const draft = draftFromExtraction(result.extraction, dealers, reps);

    await supabase
      .from("intake_documents")
      .update({
        status: "ready",
        extraction: result.extraction,
        draft,
        customer_id: draft.customer_id,
        model: result.model,
        usage: result.usage,
        error: null,
        extracted_at: new Date().toISOString(),
      })
      .eq("id", intakeId);
  } catch (e) {
    console.error("work order reader", intakeId, e);
    await supabase
      .from("intake_documents")
      .update({
        status: "failed",
        error: e instanceof ReaderError ? e.message : "Something went wrong reading this work order. Try again.",
      })
      .eq("id", intakeId);
  }
}
