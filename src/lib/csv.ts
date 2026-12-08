// CAD export import. Runs entirely in the browser: only the four approved
// columns (time, unit, status, event type) are kept. Every other column, such
// as caller, address, patient or narrative, is dropped before anything is saved.

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

export interface CadMapping {
  time: string;
  unit: string;
  status: string;
  event_type: string;
}

export interface CadRow {
  event_time: string | null;
  unit: string;
  event_type: string;
  needs_review: boolean;
}

function pad(n: number | string) {
  return String(n).padStart(2, "0");
}

// Accepts "2026-11-01 14:02:11", "11/01/2026 14:02", "14:02:11" (uses the incident date) and ISO forms.
export function parseCadTime(raw: string, incidentDate: string | null): string | null {
  const s = raw.trim();
  if (!s) return null;
  let date: string | null = null;
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) date = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  else {
    m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (m) {
      const y = m[3].length === 2 ? `20${m[3]}` : m[3];
      date = `${y}-${pad(m[1])}-${pad(m[2])}`;
    }
  }
  const t = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!t) return null;
  let h = Number(t[1]);
  if (t[4]) {
    const pm = t[4].toUpperCase() === "PM";
    if (pm && h < 12) h += 12;
    if (!pm && h === 12) h = 0;
  }
  if (h > 23 || Number(t[2]) > 59) return null;
  const d = date ?? incidentDate;
  if (!d) return null;
  return `${d}T${pad(h)}:${t[2]}:${t[3] ?? "00"}`;
}

export function guessColumn(headers: string[], kind: keyof CadMapping): string {
  const patterns: Record<keyof CadMapping, RegExp> = {
    time: /time|date|stamp/i,
    unit: /unit|apparatus|resource/i,
    status: /status|action|activity/i,
    event_type: /event|type|code|description/i,
  };
  return headers.find((h) => patterns[kind].test(h)) ?? "";
}

export function mapRows(rows: string[][], mapping: CadMapping, incidentDate: string | null): { kept: CadRow[]; dropped: string[] } {
  const [header, ...body] = rows;
  const idx = (name: string) => (name ? header.indexOf(name) : -1);
  const ti = idx(mapping.time), ui = idx(mapping.unit), si = idx(mapping.status), ei = idx(mapping.event_type);
  const used = new Set([ti, ui, si, ei].filter((i) => i >= 0));
  const dropped = header.filter((_, i) => !used.has(i));
  const kept: CadRow[] = [];
  for (const r of body.slice(0, 2000)) {
    const time = ti >= 0 ? parseCadTime(r[ti] ?? "", incidentDate) : null;
    const status = si >= 0 ? (r[si] ?? "").trim() : "";
    const type = ei >= 0 ? (r[ei] ?? "").trim() : "";
    const unit = ui >= 0 ? (r[ui] ?? "").trim() : "";
    if (!status && !type && !unit) continue;
    kept.push({
      event_time: time,
      unit: unit.slice(0, 60),
      event_type: [status, type].filter(Boolean).join(" · ").slice(0, 120),
      needs_review: ti >= 0 && !time && Boolean((r[ti] ?? "").trim()),
    });
  }
  return { kept, dropped };
}
