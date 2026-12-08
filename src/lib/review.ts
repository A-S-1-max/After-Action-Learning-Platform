import { supabase } from "./supabase";
import { signedUrls } from "./media";
import type { Flag, Incident, Interpretation, MissingItem, Photo, ReferenceDoc, Section, TimelineEvent, TrainingSuggestion } from "./types";

export interface ReviewData {
  incident: Incident;
  sections: Section[];
  timeline: TimelineEvent[];
  photos: Photo[];
  photoUrls: Record<string, string>;
  interpretations: Interpretation[];
  suggestions: TrainingSuggestion[];
  flags: Flag[];
  missing: MissingItem[];
  references: Record<string, ReferenceDoc>;
}

export async function loadReview(id: string): Promise<ReviewData | null> {
  const { data: incident, error } = await supabase.from("incidents").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!incident) return null;
  const [sections, timeline, photos, interpretations, suggestions, flags, missing] = await Promise.all([
    supabase.from("sections").select("*").eq("incident_id", id),
    supabase.from("timeline_events").select("*").eq("incident_id", id).order("event_time", { ascending: true, nullsFirst: false }).order("created_at"),
    supabase.from("photos").select("*").eq("incident_id", id).order("sort_order").order("created_at"),
    supabase.from("interpretations").select("*").eq("incident_id", id).order("created_at"),
    supabase.from("training_suggestions").select("*").eq("incident_id", id).order("created_at"),
    supabase.from("flags").select("*").eq("incident_id", id).order("created_at"),
    supabase.from("missing_items").select("*").eq("incident_id", id).order("created_at"),
  ]);
  const sugg = (suggestions.data ?? []) as TrainingSuggestion[];
  const refIds = [...new Set(sugg.map((s) => s.reference_id).filter(Boolean) as string[])];
  const refs: Record<string, ReferenceDoc> = {};
  if (refIds.length) {
    const { data } = await supabase.from("reference_docs").select("*").in("id", refIds);
    for (const r of (data ?? []) as ReferenceDoc[]) refs[r.id] = r;
  }
  const ph = (photos.data ?? []) as Photo[];
  const urls = await signedUrls(ph.map((p) => p.storage_path));
  return {
    incident: incident as Incident,
    sections: (sections.data ?? []) as Section[],
    timeline: (timeline.data ?? []) as TimelineEvent[],
    photos: ph,
    photoUrls: urls,
    interpretations: (interpretations.data ?? []) as Interpretation[],
    suggestions: sugg,
    flags: (flags.data ?? []) as Flag[],
    missing: (missing.data ?? []) as MissingItem[],
    references: refs,
  };
}

// What crews see: accepted AI items only.
export function crewView(d: ReviewData) {
  return {
    interpretations: d.interpretations.filter((i) => i.status === "accepted"),
    suggestions: d.suggestions.filter((s) => s.status === "accepted"),
  };
}

export function exportData(d: ReviewData, headings: { key: string; title: string }[]) {
  const v = crewView(d);
  const i = d.incident;
  return {
    format: "aalp-review",
    version: 1,
    exported_at: new Date().toISOString(),
    incident: {
      title: i.title, summary: i.summary_line, incident_number: i.incident_number, incident_type: i.incident_type,
      date: i.occurred_on, units: i.units, key_lesson: i.key_lesson, status: i.status,
      submitted_at: i.submitted_at, approved_at: i.approved_at, published_at: i.published_at,
    },
    sections: headings.map((h) => ({ heading: h.title, text: d.sections.find((s) => s.heading_key === h.key)?.body ?? null })).filter((s) => s.text),
    timeline: d.timeline.map((t) => ({ time: t.event_time, time_kind: t.time_kind, source: t.source, unit: t.unit, event: t.event_type, description: t.description })),
    interpretations: v.interpretations.map((x) => ({ text: x.body, evidence: x.evidence })),
    training: v.suggestions.map((s) => ({
      title: s.title, text: s.body, observation: s.observation, source_checked: s.validated, quote: s.quote,
      source: s.reference_id ? { title: d.references[s.reference_id]?.title, publisher: d.references[s.reference_id]?.publisher, edition: d.references[s.reference_id]?.edition, locator: s.locator } : null,
    })),
    photos: d.photos.map((p) => ({ caption: p.caption })),
  };
}
