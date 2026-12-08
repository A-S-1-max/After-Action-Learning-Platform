import type { Member, Settings, TimelineEvent } from "./types";

export function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00`) : new Date(d);
  if (Number.isNaN(date.getTime())) return d;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function fmtDateTime(d: string | null | undefined): string {
  if (!d) return "—";
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return d;
  return date.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// Timeline times are stored as the department's local clock time, as recorded.
export function clock(t: string | null): string {
  if (!t) return "";
  const m = t.match(/(\d{2}:\d{2}(?::\d{2})?)/);
  return m ? m[1] : t;
}

export function timeLabel(e: TimelineEvent): string {
  if (e.time_kind === "unknown" || !e.event_time) return "Time unknown";
  return e.time_kind === "estimate" ? `≈${clock(e.event_time).slice(0, 5)}` : clock(e.event_time);
}

export function initials(name: string | null | undefined, email?: string | null): string {
  const src = (name || email || "?").trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function personName(m: Pick<Member, "display_name" | "email"> | undefined | null): string {
  if (!m) return "Unknown";
  return m.display_name || m.email || "Unknown";
}

export function roleTitle(settings: Settings | null, role: string): string {
  return settings?.role_titles?.[role] ?? ({ bc: "Battalion Chief", deputy: "Deputy Fire Chief", crew: "Crew", admin: "Admin" } as Record<string, string>)[role] ?? role;
}

const TAG_TONES = ["amber", "blue", "violet", "green", "red", "slate"];
export function tagTone(type: string): string {
  const t = type.toLowerCase();
  if (t.includes("structure")) return "amber";
  if (t.includes("wild") || t.includes("brush")) return "blue";
  if (t.includes("hazmat") || t.includes("gas")) return "violet";
  if (t.includes("vehicle")) return "green";
  if (t.includes("mci") || t.includes("casualty") || t.includes("rescue")) return "red";
  let h = 0;
  for (const c of t) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TAG_TONES[h % TAG_TONES.length];
}

// A darker shade of the accent for text on light backgrounds.
export function darken(hex: string, amount = 0.45): string {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "#8A5A00";
  const ch = (i: number) => Math.round(parseInt(m[i], 16) * (1 - amount)).toString(16).padStart(2, "0");
  return `#${ch(1)}${ch(2)}${ch(3)}`;
}

export function randomName(): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "review";
}

export const REF_TYPE_LABEL: Record<string, string> = {
  requirement: "Requirement",
  guidance: "Guidance, not a requirement",
  lodd: "Line-of-duty death report",
  close_call: "Close-call report",
  policy: "Department policy",
  other: "Reference",
};
