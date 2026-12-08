import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { callAi, errorText, supabase } from "../lib/supabase";
import { useApp } from "../lib/app";
import { loadReview, type ReviewData } from "../lib/review";
import { cleanImage, removeFiles, upload } from "../lib/media";
import { guessColumn, mapRows, parseCsv, type CadMapping, type CadRow } from "../lib/csv";
import { fmtDateTime, randomName, REF_TYPE_LABEL, timeLabel } from "../lib/util";
import { Band, Footer, Loading } from "../components/Shell";
import type { Flag, Heading, MissingItem, TimelineEvent } from "../lib/types";

const STEPS = ["Details & questions", "Photos", "CAD & timeline", "Organize", "Training", "Check & submit"];
const NON_TEXT = new Set(["timeline", "training", "resources"]);

type Busy = string | null;

export function Editor() {
  const { id = "" } = useParams();
  const { member, settings, toast } = useApp();
  const [data, setData] = useState<ReviewData | null | undefined>(undefined);
  const [step, setStep] = useState(0);
  const [err, setErr] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await loadReview(id));
    } catch (e) {
      setErr(errorText(e));
      setData(null);
    }
  }, [id]);

  useEffect(() => {
    reload();
  }, [reload]);

  if (data === undefined) return <main className="wrap"><Loading /></main>;
  if (!data) return <main className="wrap" style={{ padding: 48 }}><div className="empty">{err ?? "Review not found."} <Link to="/work">Back</Link></div></main>;
  const i = data.incident;
  const editable = member?.role === "bc" && i.created_by === member.user_id && (i.status === "draft" || i.status === "returned");
  if (!editable) {
    return <main className="wrap" style={{ padding: 48 }}><div className="empty">This review can't be edited now. <Link to={`/review/${i.id}`}>View it</Link></div></main>;
  }
  // Demo accounts never use AI, whatever the department setting.
  const aiOn = (settings?.ai_provider ?? "off") !== "off" && !member?.is_demo;
  const answered = Object.values(i.answers ?? {}).some((a) => a?.trim());
  const done = [
    answered && i.title !== "New incident review",
    data.photos.length > 0 && data.photos.every((p) => p.no_people_confirmed),
    data.timeline.length > 0,
    data.sections.length > 0,
    data.interpretations.some((x) => x.status === "accepted") || data.suggestions.some((x) => x.status === "accepted"),
    false,
  ];
  const props: StepProps = { data, reload, aiOn, toast, setErr };

  return (
    <>
      <Band>
        <p className="eyebrow">{i.status === "returned" ? "Returned for correction" : "Draft"} · only you can see this</p>
        <h1>{i.title}</h1>
        <p className="band-sub">Work through the steps in any order. Nothing reaches crews until the {settings?.role_titles?.deputy ?? "Deputy Chief"} approves it.</p>
      </Band>
      <main className="wrap" style={{ paddingBottom: 48 }}>
        <ol className="stepper" aria-label="Steps">
          {STEPS.map((s, n) => (
            <li key={s}>
              <button type="button" className={done[n] ? "done" : ""} aria-current={step === n ? "step" : undefined} onClick={() => { setErr(null); setStep(n); }}>
                <span className="n">{n + 1}{done[n] ? " ✓" : ""}{step === n ? " · NOW" : ""}</span>{s}
              </button>
            </li>
          ))}
        </ol>
        {i.status === "returned" && i.return_comment && (
          <div className="notice bad" style={{ marginBottom: 20 }}>
            <p className="label" style={{ marginBottom: 4 }}>Returned with comments</p>
            <p className="pre">{i.return_comment}</p>
          </div>
        )}
        {err && <p className="error" role="alert" style={{ marginBottom: 16 }}>{err}</p>}
        {step === 0 && <StepDetails {...props} />}
        {step === 1 && <StepPhotos {...props} />}
        {step === 2 && <StepTimeline {...props} />}
        {step === 3 && <StepOrganize {...props} />}
        {step === 4 && <StepTraining {...props} />}
        {step === 5 && <StepSubmit {...props} />}
        <div className="row" style={{ marginTop: 24, justifyContent: "space-between" }}>
          <button type="button" className="btn" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>Back</button>
          <Link to={`/review/${i.id}`} className="small">Preview what crews will see</Link>
          <button type="button" className="btn primary" disabled={step === STEPS.length - 1} onClick={() => setStep((s) => s + 1)}>Next step</button>
        </div>
      </main>
      <Footer />
    </>
  );
}

interface StepProps {
  data: ReviewData;
  reload: () => Promise<void>;
  aiOn: boolean;
  toast: (m: string) => void;
  setErr: (e: string | null) => void;
}

// ------------------------------------------------------------------ 1. details

function StepDetails({ data, reload, toast, setErr }: StepProps) {
  const { settings } = useApp();
  const i = data.incident;
  const [f, setF] = useState({
    title: i.title === "New incident review" ? "" : i.title,
    summary_line: i.summary_line ?? "",
    incident_number: i.incident_number ?? "",
    incident_type: i.incident_type,
    occurred_on: i.occurred_on ?? "",
    units: i.units ?? "",
    key_lesson: i.key_lesson ?? "",
  });
  const [answers, setAnswers] = useState<Record<string, string>>(i.answers ?? {});
  const [busy, setBusy] = useState(false);
  const headings = settings?.headings ?? [];
  const questions = settings?.questions ?? [];
  const types = settings?.incident_types ?? [];

  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (!f.title.trim()) {
      setErr("Give the review a title.");
      return;
    }
    setBusy(true);
    setErr(null);
    const { error } = await supabase.from("incidents").update({
      title: f.title.trim(),
      summary_line: f.summary_line.trim() || null,
      incident_number: f.incident_number.trim() || null,
      incident_type: f.incident_type,
      occurred_on: f.occurred_on || null,
      units: f.units.trim() || null,
      key_lesson: f.key_lesson.trim() || null,
      answers: Object.fromEntries(Object.entries(answers).filter(([, v]) => v?.trim())),
    }).eq("id", i.id);
    setBusy(false);
    if (error) setErr(errorText(error));
    else {
      toast("Saved.");
      reload();
    }
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <form className="stack" style={{ gap: 24 }} onSubmit={save}>
      <section className="card stack">
        <h2>Incident details</h2>
        <div className="notice warn small">No patient information anywhere in this review: no names, ages, conditions, care, transport or hospital details. Use units and roles, not people's names.</div>
        <div className="grid2">
          <label className="field"><span className="req">Title</span><input type="text" maxLength={200} value={f.title} onChange={set("title")} placeholder="Residential structure fire" required /></label>
          <label className="field">Incident type
            <select value={f.incident_type} onChange={set("incident_type")}>
              {[...new Set([...types, f.incident_type])].map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label className="field">Date<input type="date" value={f.occurred_on} onChange={set("occurred_on")} /></label>
          <label className="field">Incident number<input type="text" maxLength={60} value={f.incident_number} onChange={set("incident_number")} /></label>
          <label className="field">Units<input type="text" maxLength={300} value={f.units} onChange={set("units")} placeholder="E1, E4, T1, BC1" /></label>
        </div>
        <label className="field">One-line description<input type="text" maxLength={300} value={f.summary_line} onChange={set("summary_line")} placeholder="Two-story single-family dwelling, fire on arrival." /></label>
        <label className="field">Key lesson, in one line<input type="text" maxLength={200} value={f.key_lesson} onChange={set("key_lesson")} /></label>
      </section>
      <section className="card stack">
        <h2>Guided questions</h2>
        <p className="muted small">Answer in your own words. Keep words like "approximately" or "I believe": they stay in the review. Leave a question blank if you don't know.</p>
        <div className="qa">
          {headings.filter((h) => questions.some((q) => q.heading === h.key)).map((h) => (
            <fieldset key={h.key} style={{ border: 0, padding: 0, margin: 0 }} className="stack">
              <legend className="label" style={{ marginBottom: 10 }}>{h.title}</legend>
              {questions.filter((q) => q.heading === h.key).map((q) => (
                <label key={q.id} className="field" style={{ color: "var(--text)" }}>{q.text}
                  <textarea rows={3} maxLength={8000} value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </section>
      <div className="row"><button type="submit" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save details and answers"}</button></div>
    </form>
  );
}

// ------------------------------------------------------------------ 2. photos

function StepPhotos({ data, reload, toast, setErr }: StepProps) {
  const { member } = useApp();
  const [busy, setBusy] = useState<Busy>(null);
  const i = data.incident;

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setErr(null);
    let n = 0;
    for (const file of Array.from(files).slice(0, 20)) {
      setBusy(`Cleaning and uploading ${++n} of ${Math.min(files.length, 20)}…`);
      try {
        const blob = await cleanImage(file);
        const path = `incidents/${i.id}/${randomName()}.jpg`;
        await upload(path, blob);
        const { error } = await supabase.from("photos").insert({ incident_id: i.id, storage_path: path, sort_order: data.photos.length + n });
        if (error) {
          await removeFiles([path]);
          throw error;
        }
      } catch (e) {
        setErr(`${file.name}: ${errorText(e)}`);
      }
    }
    setBusy(null);
    await reload();
  }

  async function update(pid: string, patch: Record<string, unknown>) {
    const { error } = await supabase.from("photos").update(patch).eq("id", pid);
    if (error) setErr(errorText(error));
    else reload();
  }

  async function remove(pid: string, path: string) {
    if (i.cover_photo_id === pid) await supabase.from("incidents").update({ cover_photo_id: null }).eq("id", i.id);
    const { error } = await supabase.from("photos").delete().eq("id", pid);
    if (error) return setErr(errorText(error));
    await removeFiles([path]);
    toast("Photo removed.");
    reload();
  }

  async function cover(pid: string) {
    const { error } = await supabase.from("incidents").update({ cover_photo_id: pid }).eq("id", i.id);
    if (error) setErr(errorText(error));
    else reload();
  }

  return (
    <section className="card stack">
      <h2>Photos</h2>
      <ul className="checks small">
        <li><span className="ok-mark">✓</span> Location data, camera details and other hidden information are removed on your device before upload.</li>
        <li><span className="warn-mark">!</span> Only photos with no patients or members of the public. Confirm each one below.</li>
      </ul>
      {member?.is_demo ? (
        <p className="notice small">Photo uploads are off for demo accounts. In real use, BCs add station, apparatus and scene photos here.</p>
      ) : (
        <label className="btn primary" style={{ alignSelf: "flex-start" }}>
          {busy ?? "Add photos"}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple className="sr-only" disabled={!!busy} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </label>
      )}
      {!data.photos.length ? <p className="muted">No photos yet.</p> : data.photos.map((p) => (
        <div key={p.id} className="photo-edit">
          <div className="ph">{data.photoUrls[p.storage_path] && <img src={data.photoUrls[p.storage_path]} alt={p.caption ?? ""} />}</div>
          <div className="stack" style={{ gap: 10 }}>
            <label className="field">Caption
              <input type="text" maxLength={300} defaultValue={p.caption ?? ""} onBlur={(e) => e.target.value !== (p.caption ?? "") && update(p.id, { caption: e.target.value.trim() || null })} />
            </label>
            <label className="check">
              <input type="checkbox" checked={p.no_people_confirmed} onChange={(e) => update(p.id, { no_people_confirmed: e.target.checked })} />
              This photo shows no patients or members of the public
            </label>
            <div className="row">
              {i.cover_photo_id === p.id ? <span className="tag tone-green">Cover photo</span> : <button type="button" className="btn small" onClick={() => cover(p.id)}>Use as cover</button>}
              <button type="button" className="btn small danger" onClick={() => remove(p.id, p.storage_path)}>Remove</button>
            </div>
          </div>
        </div>
      ))}
    </section>
  );
}

// ------------------------------------------------------------------ 3. timeline

function StepTimeline({ data, reload, toast, setErr }: StepProps) {
  const { settings } = useApp();
  const i = data.incident;
  const [rows, setRows] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState("");
  const [mapping, setMapping] = useState<CadMapping>({ time: "", unit: "", status: "", event_type: "" });
  const [busy, setBusy] = useState(false);
  const [ev, setEv] = useState({ kind: "exact" as TimelineEvent["time_kind"], date: i.occurred_on ?? "", time: "", unit: "", description: "" });

  async function readFile(file: File | undefined) {
    if (!file) return;
    setErr(null);
    if (file.size > 5 * 1024 * 1024) return setErr("That file is over 5 MB.");
    const parsed = parseCsv(await file.text());
    if (parsed.length < 2) return setErr("That file has no rows to import.");
    const headers = parsed[0].map((h) => h.trim());
    parsed[0] = headers;
    const saved = settings?.cad_mapping;
    const pick = (k: keyof CadMapping) => (saved?.[k] && headers.includes(saved[k]) ? saved[k] : guessColumn(headers, k));
    setMapping({ time: pick("time"), unit: pick("unit"), status: pick("status"), event_type: pick("event_type") });
    setFileName(file.name);
    setRows(parsed);
  }

  const preview = useMemo(() => (rows ? mapRows(rows, mapping, i.occurred_on) : null), [rows, mapping, i.occurred_on]);

  async function importRows(kept: CadRow[]) {
    setBusy(true);
    const { error } = await supabase.from("timeline_events").insert(kept.map((r) => ({
      incident_id: i.id,
      source: "cad",
      time_kind: r.event_time ? "exact" : "unknown",
      event_time: r.event_time,
      unit: r.unit || null,
      event_type: r.event_type || null,
      needs_review: r.needs_review,
    })));
    setBusy(false);
    if (error) return setErr(errorText(error));
    toast(`Imported ${kept.length} CAD events.`);
    setRows(null);
    reload();
  }

  async function addEvent(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!ev.description.trim() && !ev.unit.trim()) return setErr("Describe the event.");
    let event_time: string | null = null;
    if (ev.kind !== "unknown") {
      if (!ev.date || !ev.time) return setErr("Enter the date and time, or choose 'Time unknown'.");
      event_time = `${ev.date}T${ev.time.length === 5 ? `${ev.time}:00` : ev.time}`;
    }
    const { error } = await supabase.from("timeline_events").insert({
      incident_id: i.id, source: "bc", time_kind: ev.kind, event_time,
      unit: ev.unit.trim() || null, description: ev.description.trim() || null,
    });
    if (error) return setErr(errorText(error));
    setEv({ ...ev, time: "", unit: "", description: "" });
    reload();
  }

  async function remove(tid: string) {
    const { error } = await supabase.from("timeline_events").delete().eq("id", tid);
    if (error) setErr(errorText(error));
    else reload();
  }

  const headers = rows?.[0] ?? [];
  const MapSel = ({ k, label }: { k: keyof CadMapping; label: string }) => (
    <label className="field">{label}
      <select value={mapping[k]} onChange={(e) => setMapping({ ...mapping, [k]: e.target.value })}>
        <option value="">— not in this file —</option>
        {headers.map((h) => <option key={h} value={h}>{h}</option>)}
      </select>
    </label>
  );

  return (
    <div className="stack" style={{ gap: 24 }}>
      <section className="card stack">
        <h2>Import CAD events</h2>
        <p className="muted small">Choose your CAD export (CSV). Only four columns are kept: time, unit, status and event type. Everything else, such as caller, address, patient or narrative, is dropped on your computer and never uploaded.</p>
        <label className="btn" style={{ alignSelf: "flex-start" }}>
          Choose CSV file
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { readFile(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {rows && preview && (
          <div className="stack">
            <p className="small"><strong>{fileName}</strong> · {rows.length - 1} rows</p>
            <div className="grid2">
              <MapSel k="time" label="Time column" />
              <MapSel k="unit" label="Unit column" />
              <MapSel k="status" label="Status column" />
              <MapSel k="event_type" label="Event type column" />
            </div>
            {preview.dropped.length > 0 && (
              <div className="notice good small"><span className="ok-mark">✓</span> {preview.dropped.length} column{preview.dropped.length === 1 ? "" : "s"} will be dropped and never leave your computer: {preview.dropped.join(", ")}</div>
            )}
            {preview.kept.some((r) => r.needs_review) && <div className="notice warn small">Some times couldn't be read. Those events are saved as "Time unknown" and marked for your review.</div>}
            <div style={{ overflowX: "auto" }}>
              <table className="data">
                <thead><tr><th>Time</th><th>Unit</th><th>Event</th></tr></thead>
                <tbody>
                  {preview.kept.slice(0, 8).map((r, n) => (
                    <tr key={n}><td className="mono">{r.event_time?.replace("T", " ") ?? "Time unknown"}</td><td>{r.unit}</td><td>{r.event_type}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row">
              <button type="button" className="btn primary" disabled={busy || !preview.kept.length} onClick={() => importRows(preview.kept)}>
                {busy ? "Importing…" : `Import ${preview.kept.length} events`}
              </button>
              <button type="button" className="btn" onClick={() => setRows(null)}>Cancel</button>
            </div>
          </div>
        )}
      </section>

      <section className="card stack">
        <h2>Add an event</h2>
        <p className="muted small">For things CAD doesn't show, such as crew accounts. Never guess a time: use "BC estimate" or "Time unknown".</p>
        <form className="stack" onSubmit={addEvent}>
          <div className="grid2">
            <label className="field">Time
              <select value={ev.kind} onChange={(e) => setEv({ ...ev, kind: e.target.value as TimelineEvent["time_kind"] })}>
                <option value="exact">Known time</option>
                <option value="estimate">BC estimate</option>
                <option value="unknown">Time unknown</option>
              </select>
            </label>
            {ev.kind !== "unknown" && <label className="field">Date<input type="date" value={ev.date} onChange={(e) => setEv({ ...ev, date: e.target.value })} /></label>}
            {ev.kind !== "unknown" && <label className="field">Clock time<input type="time" step={1} value={ev.time} onChange={(e) => setEv({ ...ev, time: e.target.value })} /></label>}
            <label className="field">Unit<input type="text" maxLength={60} value={ev.unit} onChange={(e) => setEv({ ...ev, unit: e.target.value })} /></label>
          </div>
          <label className="field">What happened<input type="text" maxLength={500} value={ev.description} onChange={(e) => setEv({ ...ev, description: e.target.value })} placeholder="Second line stretched to Division B" /></label>
          <div className="row"><button type="submit" className="btn primary">Add event</button></div>
        </form>
      </section>

      <section className="card stack">
        <h2>Timeline</h2>
        {!data.timeline.length ? <p className="muted">No events yet.</p> : (
          <ol className="timeline">
            {data.timeline.map((t) => (
              <li key={t.id} style={{ gridTemplateColumns: "96px 110px minmax(0,1fr) auto" }}>
                <span className={`t-time${t.time_kind === "estimate" ? " est" : ""}`}>{timeLabel(t)}</span>
                <span className={`src ${t.source === "cad" ? "src-cad" : t.time_kind === "estimate" ? "src-est" : "src-bc"}`}>{t.source === "cad" ? "CAD" : t.time_kind === "estimate" ? "BC estimate" : "BC"}</span>
                <span>{[t.unit, t.event_type, t.description].filter(Boolean).join(" — ")}{t.needs_review && <span className="tiny" style={{ color: "var(--accent-text)" }}> · time couldn't be read</span>}</span>
                <button type="button" className="btn small danger" onClick={() => remove(t.id)} aria-label="Remove event">Remove</button>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ 4. organize

function StepOrganize({ data, reload, aiOn, toast, setErr }: StepProps) {
  const { settings } = useApp();
  const [busy, setBusy] = useState(false);
  const headings: Heading[] = (settings?.headings ?? []).filter((h) => !NON_TEXT.has(h.key));
  const i = data.incident;

  async function organize() {
    setBusy(true);
    setErr(null);
    try {
      const r = await callAi<{ sections_written: number; sections_kept: number; missing_added: number }>({ action: "organize", incident_id: i.id });
      toast(`Organized ${r.sections_written} sections${r.sections_kept ? `, kept ${r.sections_kept} you edited` : ""}. ${r.missing_added} questions for you.`);
      await reload();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveSection(key: string, body: string) {
    const prior = data.sections.find((s) => s.heading_key === key);
    if ((prior?.body ?? "") === body) return;
    const res = prior
      ? await supabase.from("sections").update({ body, source: "bc" }).eq("incident_id", i.id).eq("heading_key", key)
      : await supabase.from("sections").insert({ incident_id: i.id, heading_key: key, body, source: "bc" });
    if (res.error) setErr(errorText(res.error));
    else reload();
  }

  return (
    <div className="stack" style={{ gap: 24 }}>
      {aiOn ? (
        <div className="notice row" style={{ justifyContent: "space-between" }}>
          <span><span style={{ color: "var(--violet)" }}>◇</span> AI sorts your answers under the standard headings and lists what's missing. It won't add facts. Check every section — nothing is published until you and the {settings?.role_titles?.deputy ?? "Deputy Chief"} approve.</span>
          <button type="button" className="btn primary" disabled={busy} onClick={organize}>{busy ? "Organizing…" : data.sections.length ? "Redo draft" : "Organize my answers"}</button>
        </div>
      ) : (
        <div className="notice">AI is off for your department. Write each section below from your answers.</div>
      )}
      <MissingList items={data.missing} reload={reload} setErr={setErr} headings={settings?.headings ?? []} />
      {headings.map((h, n) => {
        const s = data.sections.find((x) => x.heading_key === h.key);
        return (
          <section key={h.key} className="card stack" style={{ gap: 10 }}>
            <div className="spread">
              <h2 style={{ fontSize: 24 }}>{n + 1} · {h.title}</h2>
              {s && <span className="tiny muted">{s.source === "ai" ? "◇ Organized by AI — check it" : "Edited by you"}</span>}
            </div>
            <textarea key={`${h.key}-${s?.body?.length ?? 0}-${s?.source}`} rows={6} maxLength={20000} defaultValue={s?.body ?? ""} aria-label={h.title}
              onBlur={(e) => saveSection(h.key, e.target.value)} placeholder={aiOn ? "Run 'Organize my answers', or write this section yourself." : "Write this section."} />
            <p className="tiny muted">Saves when you click away.</p>
          </section>
        );
      })}
    </div>
  );
}

function MissingList({ items, reload, setErr, headings }: { items: MissingItem[]; reload: () => Promise<void>; setErr: (e: string | null) => void; headings: Heading[] }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const open = items.filter((m) => m.status === "open");
  if (!items.length) return null;

  async function answer(m: MissingItem, status: "answered" | "unknown") {
    const text = (drafts[m.id] ?? "").trim();
    if (status === "answered" && !text) return setErr("Type an answer, or choose 'Not known'.");
    const { error } = await supabase.from("missing_items").update({ answer: status === "answered" ? text : null, status }).eq("id", m.id);
    if (error) setErr(errorText(error));
    else reload();
  }

  return (
    <section className="card stack" style={{ gap: 12 }}>
      <div className="spread"><h2 style={{ fontSize: 24 }}>Missing information</h2><span className="small muted">{open.length} open · AI won't guess</span></div>
      {items.map((m) => (
        <div key={m.id} className="miss">
          <p className="label" style={{ marginBottom: 6 }}>{headings.find((h) => h.key === m.heading_key)?.title ?? m.heading_key}</p>
          <p style={{ marginBottom: 8 }}>{m.question}</p>
          {m.status === "open" ? (
            <>
              <textarea rows={2} maxLength={5000} value={drafts[m.id] ?? ""} onChange={(e) => setDrafts({ ...drafts, [m.id]: e.target.value })} aria-label={m.question} />
              <div className="row" style={{ marginTop: 8 }}>
                <button type="button" className="btn small primary" onClick={() => answer(m, "answered")}>Add answer</button>
                <button type="button" className="btn small" onClick={() => answer(m, "unknown")}>Not known — say so in the review</button>
              </div>
            </>
          ) : (
            <p className="small"><span className="ok-mark">✓</span> {m.status === "unknown" ? "Marked not known" : m.answer} <button type="button" className="linkbtn small" onClick={async () => { await supabase.from("missing_items").update({ status: "open", answer: null }).eq("id", m.id); reload(); }}>Change</button></p>
          )}
        </div>
      ))}
      {open.length === 0 && <p className="small muted">All answered. Run "Redo draft" to fold your answers into the sections.</p>}
    </section>
  );
}

// ------------------------------------------------------------------ 5. training

interface Hit { id: string; reference_id: string; locator: string; content: string; title: string; publisher: string | null; edition: string | null; ref_type: string }

function StepTraining({ data, reload, aiOn, toast, setErr }: StepProps) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const i = data.incident;

  async function suggest() {
    setBusy(true);
    setErr(null);
    setNote(null);
    try {
      const r = await callAi<{ interpretations_added: number; suggestions_added: number; suggestions_dropped: number; note?: string }>({ action: "interpret", incident_id: i.id });
      toast(`${r.interpretations_added} interpretations, ${r.suggestions_added} source-checked training suggestions.`);
      setNote([r.note, r.suggestions_dropped ? `${r.suggestions_dropped} suggestion(s) were dropped because their quote wasn't found word for word in the source.` : ""].filter(Boolean).join(" ") || null);
      await reload();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(table: "interpretations" | "training_suggestions", rid: string, status: string) {
    const { error } = await supabase.from(table).update({ status }).eq("id", rid);
    if (error) setErr(errorText(error));
    else reload();
  }

  async function removeRow(table: "interpretations" | "training_suggestions", rid: string) {
    const { error } = await supabase.from(table).delete().eq("id", rid);
    if (error) setErr(errorText(error));
    else reload();
  }

  const Choice = ({ table, row }: { table: "interpretations" | "training_suggestions"; row: { id: string; status: string; from_ai: boolean } }) => (
    <div className="row" style={{ marginTop: 10 }}>
      {row.status === "accepted" ? <span className="tag tone-green">Accepted</span> : row.status === "rejected" ? <span className="tag tone-red">Rejected</span> : <span className="tag tone-slate">Waiting for you</span>}
      {row.status !== "accepted" && <button type="button" className="btn small primary" onClick={() => setStatus(table, row.id, "accepted")}>Accept</button>}
      {row.status !== "rejected" && <button type="button" className="btn small" onClick={() => setStatus(table, row.id, "rejected")}>Reject</button>}
      {!row.from_ai && <button type="button" className="btn small danger" onClick={() => removeRow(table, row.id)}>Delete</button>}
    </div>
  );

  return (
    <div className="stack" style={{ gap: 24 }}>
      {aiOn ? (
        <div className="notice row" style={{ justifyContent: "space-between" }}>
          <span><span style={{ color: "var(--violet)" }}>◇</span> AI offers interpretations and training drills. Each drill must quote your reference library word for word, or it's dropped. Accept only what you agree with — crews see accepted items only.</span>
          <button type="button" className="btn primary" disabled={busy} onClick={suggest}>{busy ? "Thinking…" : "Suggest interpretations & training"}</button>
        </div>
      ) : <div className="notice">AI is off for your department. Add your own interpretations and training below.</div>}
      {note && <div className="notice warn small">{note}</div>}

      <section className="card stack">
        <h2>Interpretations</h2>
        {!data.interpretations.length && <p className="muted">None yet.</p>}
        {data.interpretations.map((x) => (
          <article key={x.id} className="ai">
            <p className="kicker k-ai">{x.from_ai ? "◇ AI interpretation" : "Your interpretation"}</p>
            <p className="pre">{x.body}</p>
            {x.evidence && <p className="small muted" style={{ marginTop: 6 }}>Based on: {x.evidence}</p>}
            <Choice table="interpretations" row={x} />
          </article>
        ))}
        <AddInterpretation incidentId={i.id} reload={reload} setErr={setErr} />
      </section>

      <section className="card stack">
        <h2>Training suggestions</h2>
        {!data.suggestions.length && <p className="muted">None yet.</p>}
        {data.suggestions.map((s) => {
          const ref = s.reference_id ? data.references[s.reference_id] : undefined;
          return (
            <article key={s.id} className={`ai ${s.validated ? "ok" : "unval"}`}>
              <p className={`kicker ${s.validated ? "k-ok" : "k-warn"}`}>{s.validated ? "✓ Source checked" : "! Unvalidated — no matching passage"}{s.from_ai ? " · AI" : " · yours"}</p>
              <h3 style={{ fontSize: 18 }}>{s.title}</h3>
              <p className="pre" style={{ marginTop: 6 }}>{s.body}</p>
              {s.observation && <p className="small muted" style={{ marginTop: 6 }}>Responds to: {s.observation}</p>}
              {s.validated && ref && (
                <blockquote className="cite">“{s.quote}”<br /><span className="tiny muted">{[ref.title, ref.edition, s.locator, REF_TYPE_LABEL[ref.ref_type]].filter(Boolean).join(" · ")}</span></blockquote>
              )}
              <Choice table="training_suggestions" row={s} />
            </article>
          );
        })}
        <AddSuggestion incidentId={i.id} reload={reload} setErr={setErr} />
      </section>
    </div>
  );
}

function AddInterpretation({ incidentId, reload, setErr }: { incidentId: string; reload: () => Promise<void>; setErr: (e: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [evidence, setEvidence] = useState("");
  if (!open) return <button type="button" className="btn" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>Add your own interpretation</button>;
  return (
    <form className="stack notice" onSubmit={async (e) => {
      e.preventDefault();
      if (!body.trim()) return;
      const { error } = await supabase.from("interpretations").insert({ incident_id: incidentId, body: body.trim(), evidence: evidence.trim() || null, from_ai: false, status: "accepted" });
      if (error) return setErr(errorText(error));
      setBody(""); setEvidence(""); setOpen(false); reload();
    }}>
      <label className="field">Interpretation<textarea rows={3} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} required /></label>
      <label className="field">Based on<input type="text" maxLength={1000} value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="Timeline 14:07 and 14:08; answer to question 4" /></label>
      <div className="row"><button type="submit" className="btn primary">Add</button><button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>
  );
}

function AddSuggestion({ incidentId, reload, setErr }: { incidentId: string; reload: () => Promise<void>; setErr: (e: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: "", body: "", observation: "", quote: "" });
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [pick, setPick] = useState<Hit | null>(null);
  if (!open) return <button type="button" className="btn" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>Add your own training suggestion</button>;

  async function search(e: React.FormEvent) {
    e.preventDefault();
    const words = q.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 2);
    if (!words.length) return;
    const { data, error } = await supabase.rpc("search_passages", { q: words.join(" or "), lim: 8 });
    if (error) setErr(errorText(error));
    setHits((data ?? []) as Hit[]);
  }

  return (
    <div className="stack notice">
      <label className="field">Drill or topic<input type="text" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      <label className="field">What crews should practice or discuss<textarea rows={3} maxLength={4000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
      <label className="field">What in this incident it responds to<input type="text" maxLength={1000} value={f.observation} onChange={(e) => setF({ ...f, observation: e.target.value })} /></label>
      <form className="row" onSubmit={search} style={{ alignItems: "flex-end" }}>
        <label className="field" style={{ flex: 1 }}>Find a supporting passage (optional)<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="water supply interior attack" /></label>
        <button type="submit" className="btn">Search references</button>
      </form>
      {hits.length > 0 && !pick && (
        <ul className="list">
          {hits.map((h) => (
            <li key={h.id} className="card tight">
              <p className="small"><strong>{h.title}</strong> · {h.locator}</p>
              <p className="small soft" style={{ marginTop: 4 }}>{h.content.slice(0, 280)}{h.content.length > 280 ? "…" : ""}</p>
              <button type="button" className="btn small" style={{ marginTop: 8 }} onClick={() => setPick(h)}>Cite this passage</button>
            </li>
          ))}
        </ul>
      )}
      {pick && (
        <div className="stack" style={{ gap: 8 }}>
          <p className="small"><strong>Citing:</strong> {pick.title} · {pick.locator} <button type="button" className="linkbtn" onClick={() => setPick(null)}>Change</button></p>
          <blockquote className="cite pre">{pick.content}</blockquote>
          <label className="field">Quote — copy one or two sentences exactly from the passage<textarea rows={2} maxLength={1500} value={f.quote} onChange={(e) => setF({ ...f, quote: e.target.value })} /></label>
        </div>
      )}
      <div className="row">
        <button type="button" className="btn primary" onClick={async () => {
          if (!f.title.trim() || !f.body.trim()) return setErr("Give the drill a name and a description.");
          const { error } = await supabase.from("training_suggestions").insert({
            incident_id: incidentId, title: f.title.trim(), body: f.body.trim(), observation: f.observation.trim() || null,
            passage_id: pick?.id ?? null, quote: pick ? f.quote.trim() || null : null, from_ai: false, status: "accepted",
          });
          if (error) return setErr(errorText(error));
          setF({ title: "", body: "", observation: "", quote: "" }); setPick(null); setHits([]); setOpen(false); reload();
        }}>Add suggestion</button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      <p className="tiny muted">The database marks a suggestion "source checked" only if your quote appears word for word in the passage.</p>
    </div>
  );
}

// ------------------------------------------------------------------ 6. check & submit

function StepSubmit({ data, reload, aiOn, toast, setErr }: StepProps) {
  const { settings, reloadAttention } = useApp();
  const nav = useNavigate();
  const [busy, setBusy] = useState<Busy>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const i = data.incident;
  const openFlags = data.flags.filter((f) => f.status === "open");
  const openMissing = data.missing.filter((m) => m.status === "open");
  const unconfirmed = data.photos.filter((p) => !p.no_people_confirmed);
  const screenedCurrent = !!i.screened_at && new Date(i.screened_at) >= new Date(i.content_updated_at);
  const pending = data.interpretations.filter((x) => x.status === "pending").length + data.suggestions.filter((x) => x.status === "pending").length;
  const ready = screenedCurrent && !openFlags.length && !openMissing.length && !unconfirmed.length && i.no_phi_confirmed;

  async function screen() {
    setBusy("Checking…");
    setErr(null);
    try {
      const r = await callAi<{ flags_added: number; open_flags: number; used_ai: boolean }>({ action: "screen", incident_id: i.id });
      toast(r.open_flags ? `${r.open_flags} item(s) to look at.` : "No sensitive information found.");
      await reload();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function resolve(f: Flag, how: "fixed" | "dismissed") {
    const note = (reasons[f.id] ?? "").trim();
    const { error } = await supabase.rpc("resolve_flag", { fid: f.id, how, note: how === "fixed" ? note || "Corrected in the text" : note });
    if (error) setErr(errorText(error));
    else reload();
  }

  async function confirmPhi(v: boolean) {
    const { error } = await supabase.from("incidents").update({ no_phi_confirmed: v }).eq("id", i.id);
    if (error) setErr(errorText(error));
    else reload();
  }

  async function submit() {
    setBusy("Submitting…");
    setErr(null);
    const { error } = await supabase.rpc("submit_review", { iid: i.id });
    setBusy(null);
    if (error) return setErr(errorText(error));
    toast(`Submitted to the ${settings?.role_titles?.deputy ?? "Deputy Chief"}.`);
    reloadAttention();
    nav("/work");
  }

  return (
    <div className="cols">
      <div className="col-main">
        <section className="card stack">
          <div className="spread">
            <h2>Sensitive-information check</h2>
            <button type="button" className="btn primary" disabled={!!busy} onClick={screen}>{busy === "Checking…" ? busy : screenedCurrent ? "Check again" : "Run the check"}</button>
          </div>
          <p className="small muted">
            Looks through every part of the review for names, ages, addresses, medical details and other patient information.
            {aiOn ? " Uses rule-based checks and AI." : " Uses rule-based checks (AI is off)."} It can miss things — you are the final check.
          </p>
          {i.screened_at && <p className="small">{screenedCurrent ? <><span className="ok-mark">✓</span> Checked {fmtDateTime(i.screened_at)}</> : <><span className="warn-mark">!</span> The review changed after the last check. Run it again.</>}</p>}
          {data.flags.map((f) => (
            <div key={f.id} className={`flag${f.status === "open" ? "" : " done"}`}>
              <p className="label" style={{ marginBottom: 4 }}>{f.status === "open" ? "✕ Sensitive info" : f.status === "fixed" ? "✓ Fixed" : "✓ Dismissed"} · {f.location}</p>
              <p>{f.reason}{f.excerpt && <> “<strong>{f.excerpt}</strong>”</>}</p>
              {f.status === "dismissed" && f.resolution_note && <p className="small muted">Reason: {f.resolution_note}</p>}
              {f.status === "open" && (
                <div className="stack" style={{ gap: 8, marginTop: 10 }}>
                  <label className="field">Why this isn't sensitive (needed to dismiss)
                    <input type="text" maxLength={1000} value={reasons[f.id] ?? ""} onChange={(e) => setReasons({ ...reasons, [f.id]: e.target.value })} />
                  </label>
                  <div className="row">
                    <button type="button" className="btn small" onClick={() => resolve(f, "fixed")}>I fixed it in the text</button>
                    <button type="button" className="btn small" disabled={(reasons[f.id] ?? "").trim().length < 10} onClick={() => resolve(f, "dismissed")}>Not sensitive — dismiss</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </section>
      </div>
      <aside className="col-side">
        <section className="card stack" style={{ padding: 20 }}>
          <h2 className="h3">Before you submit</h2>
          <ul className="checks">
            <li><Mark ok={screenedCurrent} /> Sensitive-information check is up to date</li>
            <li><Mark ok={!openFlags.length} /> {openFlags.length ? `${openFlags.length} open flag(s)` : "No open flags"}</li>
            <li><Mark ok={!openMissing.length} /> {openMissing.length ? `${openMissing.length} missing-information question(s) open (step 4)` : "Missing information answered"}</li>
            <li><Mark ok={!unconfirmed.length} /> {unconfirmed.length ? `${unconfirmed.length} photo(s) not confirmed (step 2)` : "Photos confirmed: no patients shown"}</li>
            {pending > 0 && <li><span className="warn-mark">!</span> {pending} AI item(s) not accepted — crews won't see them</li>}
          </ul>
          <label className="check">
            <input type="checkbox" checked={i.no_phi_confirmed} onChange={(e) => confirmPhi(e.target.checked)} />
            I confirm this review contains no patient information.
          </label>
          <button type="button" className="btn primary" disabled={!ready || !!busy} onClick={submit}>
            {busy === "Submitting…" ? busy : `Submit to the ${settings?.role_titles?.deputy ?? "Deputy Chief"}`}
          </button>
          <p className="tiny muted">After you submit, you can't edit unless it's returned to you.</p>
        </section>
      </aside>
    </div>
  );
}

function Mark({ ok }: { ok: boolean }) {
  return ok ? <span className="ok-mark" aria-label="Done">✓</span> : <span className="bad-mark" aria-label="Not done">✕</span>;
}
