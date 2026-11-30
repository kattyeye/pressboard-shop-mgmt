// Renders the synthetic work orders in fixtures.mjs to files the reader can
// take: a clean PDF, or JPEG "phone photos" (tilted, soft, on a table).
// Usage: node scripts/work-orders/render.mjs [outDir]
// Writes <outDir>/<id>/page-N.(pdf|jpg) and expected.json.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { FIXTURES, total } from "./fixtures.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const OUT = process.argv[2] ?? path.join(path.dirname(new URL(import.meta.url).pathname), "out");
const SIZE_COLS = ["YS", "YM", "YL", "S", "M", "L", "XL", "2XL", "3XL"];

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const lineTotal = (it) => it.written_total ?? total(it.sizes);

const css = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111; background: #fff; }
  .page { width: 816px; min-height: 1056px; padding: 44px 48px; position: relative; }
  h1 { font-size: 22px; margin: 0; letter-spacing: .02em; }
  .sub { font-size: 11px; color: #444; margin-top: 2px; }
  .title { position: absolute; top: 44px; right: 48px; text-align: right; }
  .title b { font-size: 20px; display: block; }
  table { border-collapse: collapse; width: 100%; font-size: 12px; }
  td, th { border: 1px solid #333; padding: 5px 6px; vertical-align: top; }
  th { background: #e9e9e9; font-size: 10.5px; text-transform: uppercase; }
  .meta td { border: none; padding: 3px 0; font-size: 12.5px; }
  .meta b { display: inline-block; min-width: 92px; color: #333; }
  .hand { font-family: "Comic Sans MS", "Segoe Print", cursive; font-size: 15px; color: #1a2a6c; }
  .num { text-align: center; }
  .rush { position: absolute; top: 120px; right: 60px; border: 3px solid #c00; color: #c00; font-weight: 900;
          font-size: 30px; padding: 4px 14px; transform: rotate(-8deg); }
  .box { border: 1.5px solid #333; padding: 10px 12px; margin-top: 14px; }
  .sig { margin-top: 40px; font-size: 11px; color: #555; }
`;

function header(f) {
  return `
    <h1>${esc(f.dealer.name)}</h1>
    <div class="sub">${esc(f.dealer.address)} · ${esc(f.dealer.phone)}</div>
    <div class="title"><b>WORK ORDER</b><span>PO # ${esc(f.po)}</span></div>
    ${f.rush ? '<div class="rush">RUSH</div>' : ""}
    <table class="meta" style="margin-top:22px;width:auto">
      <tr><td><b>Sales rep</b> ${esc(f.rep.name)} &nbsp; ${esc(f.rep.email)}</td></tr>
      <tr><td><b>Customer</b> <span class="hand">${esc(f.team)}</span></td></tr>
      <tr><td><b>In hands</b> <span class="hand">${esc(f.in_hands_printed)}</span></td></tr>
      ${f.ship_to ? `<tr><td><b>Ship to</b> ${esc(f.ship_to)}</td></tr>` : ""}
    </table>`;
}

function gridItems(f) {
  const rows = f.items
    .map(
      (it) => `<tr>
        <td>${esc(it.style ?? "")}</td>
        <td>${esc(it.description)}<br><small>${esc(it.decoration)}</small></td>
        <td>${esc(it.color)}</td>
        ${SIZE_COLS.map((s) => `<td class="num hand">${it.sizes[s] ?? ""}</td>`).join("")}
        <td class="num hand">${it.sizes["One size"] ?? ""}</td>
        <td class="num hand"><b>${lineTotal(it)}</b></td>
      </tr>`,
    )
    .join("");
  return `<table style="margin-top:20px">
    <tr><th>Style</th><th style="width:34%">Item / decoration</th><th>Color</th>
      ${SIZE_COLS.map((s) => `<th>${s}</th>`).join("")}<th>OSFA</th><th>Total</th></tr>
    ${rows}
    ${Array.from({ length: 5 - f.items.length }, () => `<tr>${"<td>&nbsp;</td>".repeat(SIZE_COLS.length + 5)}</tr>`).join("")}
  </table>`;
}

function inlineItems(f) {
  return f.items
    .map(
      (it, i) => `<div class="box">
        <b>${i + 1}.</b> ${esc(it.description)}, ${esc(it.color)}
        <div style="font-size:12px;margin:4px 0 6px">${esc(it.decoration)}</div>
        <span class="hand">${Object.entries(it.sizes).map(([s, q]) => `${s}-${q}`).join(" &nbsp; ")}</span>
        <span style="float:right">Qty: <span class="hand"><b>${lineTotal(it)}</b></span></span>
      </div>`,
    )
    .join("");
}

function boxedItems(f) {
  return f.items
    .map(
      (it) => `<table style="margin-top:18px">
        <tr><th>Style</th><th>Description</th><th>Color</th><th>Decoration</th></tr>
        <tr><td>${esc(it.style ?? "")}</td><td>${esc(it.description)}</td><td>${esc(it.color)}</td><td>${esc(it.decoration)}</td></tr>
      </table>
      <table style="margin-top:6px;width:auto">
        <tr>${Object.keys(it.sizes).map((s) => `<th>${s}</th>`).join("")}<th>Total</th></tr>
        <tr>${Object.values(it.sizes).map((q) => `<td class="num hand">${q}</td>`).join("")}<td class="num hand"><b>${lineTotal(it)}</b></td></tr>
      </table>`,
    )
    .join("");
}

function pages(f) {
  const items = f.layout === "inline" ? inlineItems(f) : f.layout === "boxed" ? boxedItems(f) : gridItems(f);
  const first = `<div class="page">${header(f)}${items}
    ${f.notes ? `<div class="box"><b>Notes:</b> ${esc(f.notes)}</div>` : ""}
    <div class="sig">Approved by ________________________ &nbsp; Date __________ &nbsp; Page 1 of ${f.pages ?? 1}</div>
  </div>`;
  if ((f.pages ?? 1) === 1) return [first];
  const roster = `<div class="page"><h1>${esc(f.dealer.name)}</h1><div class="sub">PO # ${esc(f.po)} · Roster</div>
    <table style="margin-top:20px;width:60%"><tr><th>Name</th><th>Number</th></tr>
      ${(f.roster ?? []).map((r) => { const [n, num] = r.split(" "); return `<tr><td class="hand">${esc(n)}</td><td class="num hand">${esc(num)}</td></tr>`; }).join("")}
    </table><div class="sig">Page 2 of 2</div></div>`;
  return [first, roster];
}

function expected(f) {
  return {
    dealer: f.dealer.name,
    dealer_po: f.po,
    rep_name: f.rep.name,
    end_client: f.team,
    in_hands_date: f.in_hands,
    is_rush: f.rush,
    items: f.items.map((it) => ({ description: it.description, sizes: it.sizes, quantity: lineTotal(it), sizes_total: total(it.sizes) })),
  };
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 816, height: 1056 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
for (const f of FIXTURES) {
  const dir = path.join(OUT, f.id);
  mkdirSync(dir, { recursive: true });
  const html = pages(f);
  if (!f.photo) {
    await page.setContent(`<style>${css} .page{page-break-after:always}</style>${html.join("")}`);
    writeFileSync(path.join(dir, "page-1.pdf"), await page.pdf({ format: "Letter", printBackground: true }));
  } else {
    for (const [i, h] of html.entries()) {
      await page.setViewportSize({ width: 816, height: 1056 });
      await page.setContent(`<style>${css}</style>${h}`);
      const shot = (await page.screenshot({ type: "png" })).toString("base64");
      // A phone photo: the sheet on a table, tilted, a little soft and warm
      await page.setViewportSize({ width: 900, height: 1200 });
      await page.setContent(`<body style="margin:0;background:radial-gradient(#8a7a66,#4d4236);height:1200px;overflow:hidden">
        <img src="data:image/png;base64,${shot}" style="position:absolute;left:52px;top:70px;width:790px;
          transform:rotate(${i % 2 ? -1.6 : 2.2}deg) skewX(-0.6deg);box-shadow:0 18px 40px rgba(0,0,0,.45);
          filter:blur(0.6px) sepia(0.12) brightness(0.96)"></body>`);
      writeFileSync(path.join(dir, `page-${i + 1}.jpg`), await page.screenshot({ type: "jpeg", quality: 72 }));
    }
  }
  writeFileSync(path.join(dir, "expected.json"), JSON.stringify(expected(f), null, 2));
  console.log("rendered", f.id);
}
await browser.close();
