import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useApp } from "../lib/app";
import { signedUrls } from "../lib/media";
import { fmtDate, tagTone } from "../lib/util";
import { Band, Footer, Loading } from "../components/Shell";
import type { LibraryRow } from "../lib/types";

export function Library() {
  const { settings, layout } = useApp();
  const [rows, setRows] = useState<LibraryRow[] | null>(null);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [year, setYear] = useState("");
  const [unit, setUnit] = useState("");
  const [applied, setApplied] = useState({ q: "", type: "", year: "", unit: "" });

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from("library").select("*").order("published_at", { ascending: false }).limit(1000);
      if (error) {
        setErr(errorText(error));
        setRows([]);
        return;
      }
      const list = (data ?? []) as LibraryRow[];
      setRows(list);
      if (!list.length) return;
      const { data: photos } = await supabase.from("photos").select("id, incident_id, storage_path, sort_order")
        .in("incident_id", list.map((r) => r.id)).order("sort_order");
      const byIncident: Record<string, string> = {};
      for (const r of list) {
        const all = (photos ?? []).filter((p) => p.incident_id === r.id);
        const pick = all.find((p) => p.id === r.cover_photo_id) ?? all[0];
        if (pick) byIncident[r.id] = pick.storage_path;
      }
      const urls = await signedUrls(Object.values(byIncident));
      setCovers(Object.fromEntries(Object.entries(byIncident).map(([id, path]) => [id, urls[path]])));
    })();
  }, []);

  const years = useMemo(() => [...new Set((rows ?? []).map((r) => r.occurred_on?.slice(0, 4)).filter(Boolean) as string[])].sort().reverse(), [rows]);
  const units = useMemo(() => [...new Set((rows ?? []).flatMap((r) => (r.units ?? "").split(/[,·;/]+/).map((u) => u.trim()).filter(Boolean)))].sort(), [rows]);
  const types = settings?.incident_types ?? [];

  const shown = useMemo(() => {
    const words = applied.q.toLowerCase().split(/\s+/).filter(Boolean);
    return (rows ?? []).filter((r) => {
      if (applied.type && r.incident_type !== applied.type) return false;
      if (applied.year && r.occurred_on?.slice(0, 4) !== applied.year) return false;
      if (applied.unit && !(r.units ?? "").split(/[,·;/]+/).map((u) => u.trim()).includes(applied.unit)) return false;
      if (!words.length) return true;
      const hay = [r.title, r.summary_line, r.key_lesson, r.units, r.incident_type, r.incident_number].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [rows, applied]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setApplied({ q, type, year, unit });
  }

  return (
    <>
      <Band tall>
        <div style={{ marginBottom: 18 }}>
          <h1>Incident library</h1>
          <p className="band-sub">Approved reviews from {settings?.name}. Learning only — never used for discipline or ranking.</p>
        </div>
        <form role="search" className="glass search-panel" onSubmit={submit}>
          <label className="field grow">Search
            <input type="search" placeholder="Lessons, units, tactics" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <label className="field narrow">Incident type
            <select value={type} onChange={(e) => { setType(e.target.value); setApplied((a) => ({ ...a, type: e.target.value })); }}>
              <option value="">All types</option>
              {types.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label className="field narrow">Year
            <select value={year} onChange={(e) => { setYear(e.target.value); setApplied((a) => ({ ...a, year: e.target.value })); }}>
              <option value="">Any year</option>
              {years.map((y) => <option key={y}>{y}</option>)}
            </select>
          </label>
          <label className="field narrow">Unit
            <select value={unit} onChange={(e) => { setUnit(e.target.value); setApplied((a) => ({ ...a, unit: e.target.value })); }}>
              <option value="">Any unit</option>
              {units.map((u) => <option key={u}>{u}</option>)}
            </select>
          </label>
          <button type="submit" className="btn primary">Search</button>
        </form>
      </Band>
      <main className="wrap" style={{ paddingTop: 28, paddingBottom: 48 }}>
        {err && <p className="error" role="alert">{err}</p>}
        {!rows ? <Loading /> : !rows.length ? (
          <div className="empty">No approved reviews yet. When the {settings?.role_titles?.deputy ?? "Deputy Chief"} approves one, it appears here.</div>
        ) : !shown.length ? (
          <div className="empty">Nothing matches. Try fewer words or clear a filter.</div>
        ) : layout === "tiles" ? (
          <ul className="tiles">
            {shown.map((r) => (
              <li key={r.id} className={`tile${r.is_read ? "" : " is-new"}`}>
                <div className="spread mono small muted">
                  <span>{fmtDate(r.occurred_on)}</span>
                  {!r.is_read && <span className="new-tag">NEW</span>}
                </div>
                <div className="cover">{covers[r.id] ? <img src={covers[r.id]} alt="" loading="lazy" /> : r.photo_count ? "Photo" : "No photos added"}</div>
                <div className="row" style={{ gap: 8 }}>
                  <span className={`tag tone-${tagTone(r.incident_type)}`}>{r.incident_type}</span>
                  {r.units && <span className="small muted">{r.units}</span>}
                </div>
                <div>
                  <h2>{r.title}</h2>
                  {(r.key_lesson || r.summary_line) && <p className="soft" style={{ marginTop: 6 }}>{r.key_lesson || r.summary_line}</p>}
                </div>
                <div className="tile-foot">
                  <span className="small muted">{r.photo_count} photo{r.photo_count === 1 ? "" : "s"} · {r.drill_count} drill{r.drill_count === 1 ? "" : "s"}</span>
                  <Link to={`/review/${r.id}`} className="btn">Open review</Link>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="list">
            {shown.map((r) => (
              <li key={r.id} className="list-row">
                <span className="mono small muted">{fmtDate(r.occurred_on)}{!r.is_read && <> <span className="new-tag">NEW</span></>}</span>
                <span className="thumb">{covers[r.id] && <img src={covers[r.id]} alt="" loading="lazy" />}</span>
                <span>
                  <span className="row" style={{ gap: 8 }}>
                    <span className={`tag tone-${tagTone(r.incident_type)}`}>{r.incident_type}</span>
                    <strong>{r.title}</strong>
                  </span>
                  <span className="small soft" style={{ display: "block", marginTop: 4 }}>{r.key_lesson || r.summary_line}</span>
                </span>
                <Link to={`/review/${r.id}`} className="btn">Open</Link>
              </li>
            ))}
          </ul>
        )}
      </main>
      <Footer />
    </>
  );
}
