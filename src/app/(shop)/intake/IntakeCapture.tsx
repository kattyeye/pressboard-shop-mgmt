"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { createClient } from "@/lib/supabase/client";
import type { IntakeFile } from "@/lib/intake/schema";
import { startIntake, submitIntake } from "./actions";

type Page = { key: string; file: File; preview: string | null; fromCamera: boolean };

const ACCEPT = "image/*,application/pdf,.heic,.heif";
const MAX_PAGES = 12;
const MAX_BYTES = 20 * 1024 * 1024;
const LONG_EDGE = 2400; // keeps small handwriting legible, files small

const isPdf = (f: File) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
const isHeic = (f: File) => /image\/hei[cf]/.test(f.type) || /\.(heic|heif)$/i.test(f.name);

/** Shrinks a photo to a JPEG. Returns null when this browser can't decode it (HEIC in Chrome); the server converts those. */
async function toJpeg(file: File): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, LONG_EDGE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return await new Promise((res) => canvas.toBlob((b) => res(b), "image/jpeg", 0.85));
  } catch {
    return null;
  }
}

export function IntakeCapture() {
  const router = useRouter();
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Release preview images when the page closes (removed pages release their own)
  const live = useRef<Page[]>([]);
  useEffect(() => {
    live.current = pages;
  }, [pages]);
  useEffect(() => () => live.current.forEach((p) => p.preview && URL.revokeObjectURL(p.preview)), []);

  function add(list: FileList | File[] | null, fromCamera: boolean) {
    if (!list) return;
    setError(null);
    const incoming = Array.from(list);
    const bad = incoming.find((f) => !(f.type.startsWith("image/") || isPdf(f) || isHeic(f)));
    if (bad) setError(`${bad.name} isn’t a photo or PDF.`);
    const big = incoming.find((f) => f.size > MAX_BYTES);
    if (big) setError(`${big.name} is over 20 MB.`);
    const ok = incoming.filter((f) => (f.type.startsWith("image/") || isPdf(f) || isHeic(f)) && f.size <= MAX_BYTES);
    setPages((prev) => {
      const room = MAX_PAGES - prev.length;
      if (ok.length > room) setError(`Up to ${MAX_PAGES} pages per work order.`);
      return [
        ...prev,
        ...ok.slice(0, room).map((file) => ({
          key: `${file.name}-${file.size}-${Math.random()}`,
          file,
          preview: isPdf(file) || isHeic(file) ? null : URL.createObjectURL(file),
          fromCamera,
        })),
      ];
    });
  }

  function remove(key: string) {
    setPages((prev) => {
      const gone = prev.find((p) => p.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return prev.filter((p) => p.key !== key);
    });
  }

  async function read() {
    if (!pages.length || busy) return;
    setError(null);
    try {
      setBusy("Getting the pages ready…");
      const prepared = await Promise.all(
        pages.map(async (p, i) => {
          if (isPdf(p.file)) return { blob: p.file as Blob, type: "application/pdf", ext: "pdf", name: p.file.name, n: i };
          const jpeg = await toJpeg(p.file);
          if (jpeg) return { blob: jpeg, type: "image/jpeg", ext: "jpg", name: p.file.name, n: i };
          // The browser couldn't decode it (HEIC in Chrome): upload as is, the server converts it
          const heic = isHeic(p.file);
          return {
            blob: p.file as Blob,
            type: heic ? "image/heic" : p.file.type,
            ext: heic ? "heic" : (p.file.name.split(".").pop() ?? "img"),
            name: p.file.name,
            n: i,
          };
        }),
      );

      const { id, prefix } = await startIntake(pages.some((p) => p.fromCamera) ? "scan" : "upload");
      const supabase = createClient();
      const files: IntakeFile[] = [];
      for (const f of prepared) {
        setBusy(`Uploading page ${f.n + 1} of ${prepared.length}…`);
        const path = `${prefix}${String(f.n + 1).padStart(2, "0")}.${f.ext}`;
        const { error: upErr } = await supabase.storage.from("intake").upload(path, f.blob, { contentType: f.type });
        if (upErr) throw new Error(`Page ${f.n + 1} didn’t upload. Check your connection and try again.`);
        files.push({ path, name: f.name, type: f.type, size: f.blob.size });
      }

      setBusy("Sending it to the reader…");
      await submitIntake(id, files);
      router.push(`/intake/${id}`);
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    }
  }

  return (
    <section
      aria-labelledby="capture-h"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        add(e.dataTransfer.files, false);
      }}
      className={`flex flex-col gap-4 rounded-[18px] border-2 bg-white px-5 py-5 ${
        dragging ? "border-dashed border-brand-text bg-brand-tint" : "border-line"
      }`}
    >
      <div>
        <h2 id="capture-h" className="text-[22px] font-bold">New work order</h2>
        <p className="text-[15px] text-muted">
          Take a photo of each page, or add photos and PDFs. On a Mac you can drag them onto this box.
        </p>
      </div>

      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          add(e.target.files, true);
          e.target.value = "";
        }}
      />
      <input
        ref={picker}
        type="file"
        accept={ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          add(e.target.files, false);
          e.target.value = "";
        }}
      />

      {pages.length > 0 && (
        <ol aria-label="Pages" className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-3">
          {pages.map((p, i) => (
            <li key={p.key} className="relative flex flex-col gap-1.5">
              <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded-xl border border-line bg-ground">
                {p.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.preview} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex flex-col items-center gap-1 text-sm font-bold text-muted">
                    <Icon name="orders" size={28} />
                    {isPdf(p.file) ? "PDF" : "Photo"}
                  </span>
                )}
              </div>
              <span className="truncate text-[13px] font-semibold">
                Page {i + 1}
                <span className="font-normal text-muted"> · {p.file.name}</span>
              </span>
              <button
                type="button"
                onClick={() => remove(p.key)}
                disabled={!!busy}
                aria-label={`Remove page ${i + 1}`}
                className="absolute top-1.5 right-1.5 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/95 text-ink shadow-sm"
              >
                <Icon name="close" size={18} />
              </button>
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() => camera.current?.click()}
          disabled={!!busy || pages.length >= MAX_PAGES}
          className={`inline-flex min-h-12 flex-[1_1_200px] items-center justify-center gap-2 rounded-xl px-4 font-bold disabled:opacity-60 ${
            pages.length ? "border border-ink bg-white text-ink" : "bg-ink text-white"
          }`}
        >
          <Icon name={pages.length ? "plus" : "camera"} />
          {pages.length ? "Add another page" : "Take a photo"}
        </button>
        <button
          type="button"
          onClick={() => picker.current?.click()}
          disabled={!!busy || pages.length >= MAX_PAGES}
          className="inline-flex min-h-12 flex-[1_1_200px] items-center justify-center gap-2 rounded-xl border border-ink bg-white px-4 font-bold text-ink disabled:opacity-60"
        >
          <Icon name="upload" />
          Choose files
        </button>
      </div>

      {pages.length > 0 && (
        <button
          type="button"
          onClick={read}
          disabled={!!busy}
          className="inline-flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-[17px] font-extrabold text-on-brand hover:brightness-95 disabled:opacity-70"
        >
          {busy ?? `Read ${pages.length === 1 ? "this page" : `these ${pages.length} pages`}`}
        </button>
      )}

      <p role="status" aria-live="polite" className={error ? "font-semibold text-warm-text" : "sr-only"}>
        {error ?? busy ?? ""}
      </p>
    </section>
  );
}
