import { useEffect, useState, type ReactNode } from "react";
import { useApp } from "../lib/app";
import { crewView, exportData, type ReviewData } from "../lib/review";
import { downloadJson, fmtDate, fmtDateTime, personName, REF_TYPE_LABEL, roleTitle, slug, tagTone, timeLabel } from "../lib/util";
import { Band } from "./Shell";
import type { Heading, Photo } from "../lib/types";

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted · waiting for approval",
  returned: "Returned for correction",
  published: "Approved · published",
};

export function ReviewView({ data, preview = false, actions, top }: { data: ReviewData; preview?: boolean; actions?: ReactNode; top?: ReactNode }) {
  const { settings, members } = useApp();
  const i = data.incident;
  const headings: Heading[] = settings?.headings ?? [];
  const v = crewView(data);
  const [active, setActive] = useState<string>(headings[0]?.key ?? "");
  const [zoom, setZoom] = useState<Photo | null>(null);
  const member = (id: string | null) => members.find((m) => m.user_id === id);
  const body = (key: string) => data.sections.find((s) => s.heading_key === key)?.body?.trim() ?? "";

  useEffect(() => {
    const els = headings.map((h) => document.getElementById(`s-${h.key}`)).filter(Boolean) as HTMLElement[];
    if (!els.length || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (vis[0]) setActive(vis[0].target.id.slice(2));
    }, { rootMargin: "-20% 0px -60% 0px" });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [headings, data]);

  useEffect(() => {
    if (!zoom) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setZoom(null);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [zoom]);

  const known = data.timeline.filter((t) => t.time_kind !== "unknown" && t.event_time);
  const unknown = data.timeline.filter((t) => t.time_kind === "unknown" || !t.event_time);
  const mainKeys = headings.filter((h) => h.key !== "lessons");
  const lessons = headings.find((h) => h.key === "lessons");
  const strip = data.photos.slice(0, 4);
  const approver = member(i.approved_by);

  function renderSection(h: Heading, n: number) {
    const id = `s-${h.key}`;
    const title = `${n} · ${h.title}`;
    if (h.key === "timeline") {
      return (
        <section key={h.key} id={id} className="card" aria-labelledby={`${id}-h`}>
          <div className="spread" style={{ marginBottom: 16 }}>
            <h2 id={`${id}-h`}>{h.title}</h2>
            <span className="small muted">Times are incident clock (CAD) unless marked</span>
          </div>
          {!data.timeline.length ? <p className="muted">No timeline events.</p> : (
            <ol className="timeline">
              {known.map((t) => (
                <li key={t.id}>
                  <span className={`t-time${t.time_kind === "estimate" ? " est" : ""}`}>{timeLabel(t)}</span>
                  <span className={`src ${t.source === "cad" ? "src-cad" : t.time_kind === "estimate" ? "src-est" : "src-bc"}`}>
                    {t.source === "cad" ? "CAD" : t.time_kind === "estimate" ? "BC estimate" : "BC"}
                  </span>
                  <span>{[t.unit, t.event_type, t.description].filter(Boolean).join(" — ")}</span>
                </li>
              ))}
            </ol>
          )}
          {unknown.length > 0 && (
            <div className="unknown-box">
              <p className="label" style={{ marginBottom: 6 }}>Time unknown · order not established</p>
              {unknown.map((t) => <p key={t.id}>{[t.unit, t.event_type, t.description].filter(Boolean).join(" — ")}</p>)}
            </div>
          )}
        </section>
      );
    }
    if (h.key === "training") {
      return (
        <section key={h.key} id={id} className="card" aria-labelledby={`${id}-h`}>
          <h2 id={`${id}-h`} style={{ marginBottom: 16 }}>{h.title}</h2>
          {body(h.key) && <p className="section-body" style={{ marginBottom: 14 }}>{body(h.key)}</p>}
          <div className="stack" style={{ gap: 14 }}>
            {v.interpretations.map((x) => (
              <article key={x.id} className="ai">
                <p className="kicker k-ai">{x.from_ai ? "◇ AI interpretation · checked by BC and Deputy" : "◇ Interpretation"}</p>
                <p className="pre">{x.body}</p>
                {x.evidence && <p className="small muted" style={{ marginTop: 8 }}>Based on: {x.evidence}</p>}
              </article>
            ))}
            {v.suggestions.map((s) => {
              const ref = s.reference_id ? data.references[s.reference_id] : undefined;
              return (
                <article key={s.id} className={`ai ${s.validated ? "ok" : "unval"}`}>
                  <p className={`kicker ${s.validated ? "k-ok" : "k-warn"}`}>{s.validated ? "✓ Training suggestion · source checked" : "! Training suggestion · unvalidated"}</p>
                  <h3 style={{ fontSize: 18, marginBottom: 6 }}>{s.title}</h3>
                  <p className="pre">{s.body}</p>
                  {s.observation && <p className="small muted" style={{ marginTop: 8 }}>Responds to: {s.observation}</p>}
                  {s.validated && ref ? (
                    <blockquote className="cite">
                      “{s.quote}”<br />
                      <span className="tiny muted">
                        {[ref.title, ref.publisher, ref.edition, s.locator, REF_TYPE_LABEL[ref.ref_type]].filter(Boolean).join(" · ")}
                        {ref.source_url && <> · <a href={ref.source_url} target="_blank" rel="noopener noreferrer">Source</a></>}
                      </span>
                    </blockquote>
                  ) : (
                    <p className="small muted" style={{ marginTop: 8 }}>No supporting passage was found in the reference library. Treat as a discussion point.</p>
                  )}
                </article>
              );
            })}
            {!v.interpretations.length && !v.suggestions.length && !body(h.key) && <p className="muted">No interpretations or training suggestions.</p>}
          </div>
        </section>
      );
    }
    if (h.key === "resources") {
      return (
        <section key={h.key} id={id} className="card" aria-labelledby={`${id}-h`}>
          <h2 id={`${id}-h`} style={{ marginBottom: 16 }}>{h.title}</h2>
          {body(h.key) && <p className="section-body" style={{ marginBottom: 14 }}>{body(h.key)}</p>}
          {data.photos.length ? <PhotoGrid photos={data.photos} urls={data.photoUrls} onOpen={setZoom} /> : <p className="muted">No photos.</p>}
          {v.suggestions.some((s) => s.validated && s.reference_id) && (
            <>
              <p className="label" style={{ margin: "18px 0 8px" }}>References cited</p>
              <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                {[...new Set(v.suggestions.filter((s) => s.validated && s.reference_id).map((s) => s.reference_id!))].map((rid) => {
                  const r = data.references[rid];
                  return r ? <li key={rid}>{[r.title, r.publisher, r.edition].filter(Boolean).join(" · ")}{r.source_url && <> · <a href={r.source_url} target="_blank" rel="noopener noreferrer">Link</a></>}</li> : null;
                })}
              </ul>
            </>
          )}
        </section>
      );
    }
    return (
      <section key={h.key} id={id} className="card" aria-labelledby={`${id}-h`}>
        <h2 id={`${id}-h`} style={{ marginBottom: 12 }}><span className="sr-only">{title}</span><span aria-hidden="true">{h.title}</span></h2>
        {body(h.key) ? <p className="section-body">{body(h.key)}</p> : <p className="muted">Nothing recorded.</p>}
      </section>
    );
  }

  return (
    <>
      <Band>
        <div className="row" style={{ alignItems: "flex-end", gap: "20px 32px" }}>
          <div style={{ flex: "999 1 560px", minWidth: 0 }}>
            <div className="row" style={{ gap: 8, marginBottom: 12 }}>
              <span className={`tag status tone-${tagTone(i.incident_type)}`}>{i.incident_type}</span>
              <span className={`tag status ${i.status === "published" ? "tone-green" : i.status === "returned" ? "tone-red" : "tone-slate"}`}>{STATUS_LABEL[i.status]}</span>
              {preview && i.status !== "published" && <span className="mono tiny" style={{ color: "#9aa3ad" }}>Preview — crews can't see this yet</span>}
            </div>
            <h1>{i.title}</h1>
            {i.summary_line && <p className="band-sub">{i.summary_line}</p>}
          </div>
          <div className="row no-print">
            {actions}
            <button type="button" className="btn primary" onClick={() => window.print()}>Print / save PDF</button>
            <button type="button" className="btn" onClick={() => downloadJson(`${slug(i.title)}.json`, exportData(data, headings))}>Download data</button>
          </div>
        </div>
        <dl className="facts">
          <div><dt>Date</dt><dd>{fmtDate(i.occurred_on)}</dd></div>
          <div><dt>Incident #</dt><dd>{i.incident_number || "—"}</dd></div>
          <div><dt>Units</dt><dd>{i.units || "—"}</dd></div>
          <div><dt>Approved</dt><dd>{i.approved_at ? `${personName(approver)} · ${fmtDate(i.approved_at)}` : "Not yet"}</dd></div>
        </dl>
      </Band>
      <main className="wrap" style={{ paddingTop: 8, paddingBottom: 48 }}>
        {top}
        <nav aria-label="Review sections" className="steps-nav">
          {headings.map((h, n) => (
            <a key={h.key} href={`#s-${h.key}`} className={active === h.key ? "active" : ""}>{n + 1} · {h.title}</a>
          ))}
        </nav>
        {strip.length > 0 && (
          <section aria-labelledby="photos-h" style={{ marginBottom: 28 }}>
            <div className="spread" style={{ marginBottom: 10 }}>
              <h2 id="photos-h" className="h3">Photos</h2>
              {data.photos.length > 4 && <a href="#s-resources" className="small">View all {data.photos.length}</a>}
            </div>
            <PhotoGrid photos={strip} urls={data.photoUrls} onOpen={setZoom} more={data.photos.length - strip.length} />
          </section>
        )}
        <div className="cols">
          <div className="col-main">
            {mainKeys.map((h) => renderSection(h, headings.indexOf(h) + 1))}
          </div>
          <aside className="col-side">
            {lessons && (
              <section id={`s-${lessons.key}`} className="card" style={{ padding: 20 }} aria-labelledby="lessons-h">
                <h2 id="lessons-h" className="h3" style={{ color: "var(--accent-text)", marginBottom: 10 }}>From the {roleTitle(settings, "bc") === "Battalion Chief" ? "BC" : roleTitle(settings, "bc")}</h2>
                {i.key_lesson && <p style={{ fontWeight: 600, marginBottom: 10 }}>{i.key_lesson}</p>}
                {body(lessons.key) ? <p className="section-body">{body(lessons.key)}</p> : !i.key_lesson && <p className="muted">Nothing recorded.</p>}
              </section>
            )}
            <section className="card" style={{ padding: 20 }} aria-labelledby="trail-h">
              <h2 id="trail-h" className="h3" style={{ marginBottom: 12 }}>Review trail</h2>
              <ul className="trail">
                <li>Drafted · {personName(member(i.created_by))} · {fmtDate(i.created_at)}</li>
                {i.screened_at && <li>Sensitive-info check · {fmtDateTime(i.screened_at)}</li>}
                {i.submitted_at && <li>Submitted · {fmtDate(i.submitted_at)}</li>}
                {i.status === "returned" && <li style={{ color: "var(--danger)" }}>Returned for correction</li>}
                {i.approved_at && <li style={{ color: "var(--ok)" }}>Approved &amp; published · {personName(approver)} · {fmtDate(i.approved_at)}</li>}
              </ul>
            </section>
          </aside>
        </div>
      </main>
      {zoom && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="Photo" onClick={() => setZoom(null)}>
          <img src={data.photoUrls[zoom.storage_path]} alt={zoom.caption ?? "Incident photo"} />
          {zoom.caption && <p>{zoom.caption}</p>}
          <button type="button" className="btn" style={{ color: "#e8eaed" }} onClick={() => setZoom(null)}>Close</button>
        </div>
      )}
    </>
  );
}

function PhotoGrid({ photos, urls, onOpen, more = 0 }: { photos: Photo[]; urls: Record<string, string>; onOpen: (p: Photo) => void; more?: number }) {
  return (
    <div className="photos">
      {photos.map((p) => (
        <figure key={p.id}>
          <button type="button" className="ph" onClick={() => onOpen(p)} aria-label={`Open photo${p.caption ? `: ${p.caption}` : ""}`}>
            {urls[p.storage_path] && <img src={urls[p.storage_path]} alt={p.caption ?? ""} loading="lazy" />}
          </button>
          {p.caption && <figcaption>{p.caption}</figcaption>}
        </figure>
      ))}
      {more > 0 && (
        <a href="#s-resources" className="ph" style={{ display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none", border: "1px dashed var(--border-strong)", borderRadius: 8, fontWeight: 600, aspectRatio: "16 / 10" }}>+ {more} more</a>
      )}
    </div>
  );
}
