import { z } from "zod";

// What Claude returns for one work order. Strict structured output: every
// field is present, missing ones are null. Sizes are a list, not a map,
// because strict schemas don't allow open-ended keys.

const SizeQty = z.object({
  size: z
    .string()
    .describe(
      'Size label, normalized to one of: YXS, YS, YM, YL, YXL, XS, S, M, L, XL, 2XL, 3XL, 4XL, 5XL, or "One size" for hats, bags and other unsized items. Keep any other size exactly as printed.',
    ),
  quantity: z.number().int().describe("How many of this size."),
});

const Item = z.object({
  style: z.string().nullable().describe("Style or item number if printed, e.g. PT-210."),
  description: z.string().describe("Garment or product with its color, e.g. 'Performance tee, navy'."),
  decoration: z
    .string()
    .nullable()
    .describe(
      "Decoration method and print locations, e.g. 'Front: Eagles script, white vinyl, 10 in. Back: names and numbers'.",
    ),
  sizes: z.array(SizeQty).describe("Size breakdown for this line, in the order printed. Leave out sizes with no quantity."),
  quantity: z
    .number()
    .int()
    .describe("The line's total quantity exactly as written on the form. Do not compute it from the sizes."),
  unit_price: z.number().nullable().describe("Price per piece if printed."),
});

export const ExtractionSchema = z.object({
  is_work_order: z.boolean().describe("False if the document is not an apparel work order or purchase order."),
  dealer_name: z.string().nullable().describe("The dealer (sporting goods store) that sent the order, as printed."),
  rep_name: z.string().nullable().describe("The dealer's sales rep on the order."),
  rep_email: z.string().nullable(),
  dealer_po: z.string().nullable().describe("The dealer's PO or work order number."),
  end_client: z.string().nullable().describe("The team, school or customer the order is for."),
  in_hands_date: z.string().nullable().describe("The date the team needs the order, as YYYY-MM-DD."),
  ship_to: z.string().nullable().describe("Ship-to name and address, if printed."),
  is_rush: z.boolean().describe("True if the form marks the order as rush."),
  items: z.array(Item),
  notes: z
    .string()
    .nullable()
    .describe("Anything else the shop needs: art notes, packaging, roster attached, special instructions."),
  flags: z
    .array(z.object({ field: z.string(), reason: z.string() }))
    .describe(
      "Every value you are not sure of: handwriting you could not read, numbers that might be wrong, parts cut off or blurry. field is a path such as 'dealer_po', 'in_hands_date', 'items[2].sizes' or 'items[0].quantity'.",
    ),
});

export type Extraction = z.infer<typeof ExtractionSchema>;

// The review form. Starts from the extraction plus dealer and rep matches,
// and is saved as the person edits it.
export const DraftSchema = z.object({
  customer_id: z.string().uuid().nullable(),
  contact_id: z.string().uuid().nullable(),
  end_client: z.string().max(200),
  dealer_po: z.string().max(100),
  in_hands_date: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
  is_rush: z.boolean(),
  notes: z.string().max(2000),
  items: z
    .array(
      z.object({
        description: z.string().max(300),
        decoration: z.string().max(500),
        sizes: z.array(z.object({ size: z.string().max(20), quantity: z.number().int().min(0).max(100000) })).max(30),
        quantity: z.number().int().min(0).max(100000),
      }),
    )
    .max(50),
});

export type Draft = z.infer<typeof DraftSchema>;
export type DraftItem = Draft["items"][number];

export type IntakeFile = { path: string; name: string; type: string; size: number };

export type IntakeStatus = "uploaded" | "reading" | "ready" | "failed" | "converted" | "discarded";

export type IntakeRow = {
  id: string;
  source: "scan" | "upload" | "email";
  status: IntakeStatus;
  files: IntakeFile[];
  customer_id: string | null;
  extraction: Extraction | null;
  draft: Draft | null;
  error: string | null;
  order_id: string | null;
  created_at: string;
  extracted_at: string | null;
  converted_at: string | null;
};
