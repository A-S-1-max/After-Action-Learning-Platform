import { useCallback, useEffect, useState } from "react";
import { errorText, supabase } from "../lib/supabase";
import { useApp } from "../lib/app";
import { REF_TYPE_LABEL } from "../lib/util";
import { Band, Footer, Loading } from "../components/Shell";
import type { Passage, ReferenceDoc } from "../lib/types";

interface Hit extends Passage { title: string; edition: string | null; ref_type: string }

export function References() {
  const { member, toast } = useApp();
  const admin = !!member?.is_admin;
  const [docs, setDocs] = useState<ReferenceDoc[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  const [passages, setPassages] = useState<Passage[]>([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [nd, setNd] = useState({ title: "", publisher: "", edition: "", ref_type: "guidance", source_url: "" });
  const [np, setNp] = useState({ locator: "", content: "" });

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("reference_docs").select("*").is("archived_at", null).order("title");
    if (error) setErr(errorText(error));
    setDocs((data ?? []) as ReferenceDoc[]);
    const { data: ps } = await supabase.from("reference_passages").select("reference_id").limit(10000);
    const c: Record<string, number> = {};
    for (const p of ps ?? []) c[p.reference_id] = (c[p.reference_id] ?? 0) + 1;
    setCounts(c);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function loadPassages(id: string) {
    const { data } = await supabase.from("reference_passages").select("id, reference_id, locator, content").eq("reference_id", id).order("locator");
    setPassages((data ?? []) as Passage[]);
  }

  async function openPassages(id: string) {
    if (openDoc === id) return setOpenDoc(null);
    setOpenDoc(id);
    await loadPassages(id);
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    const words = q.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 2);
    if (!words.length) return setHits(null);
    const { data, error } = await supabase.rpc("search_passages", { q: words.join(" or "), lim: 20 });
    if (error) setErr(errorText(error));
    setHits((data ?? []) as Hit[]);
  }

  async function addDoc(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (nd.source_url && !nd.source_url.startsWith("https://")) return setErr("Links must start with https://");
    const { error } = await supabase.from("reference_docs").insert({
      title: nd.title.trim(), publisher: nd.publisher.trim() || null, edition: nd.edition.trim() || null,
      ref_type: nd.ref_type, source_url: nd.source_url.trim() || null, added_by: member!.user_id,
    });
    if (error) return setErr(errorText(error));
    setNd({ title: "", publisher: "", edition: "", ref_type: "guidance", source_url: "" });
    toast("Reference added. Now add its passages.");
    load();
  }

  async function addPassage(e: React.FormEvent, rid: string) {
    e.preventDefault();
    setErr(null);
    const { error } = await supabase.from("reference_passages").insert({ reference_id: rid, locator: np.locator.trim(), content: np.content.trim() });
    if (error) return setErr(errorText(error));
    setNp({ locator: "", content: "" });
    await loadPassages(rid);
    load();
  }

  async function removePassage(pid: string, rid: string) {
    const { error } = await supabase.from("reference_passages").delete().eq("id", pid);
    if (error) return setErr(errorText(error));
    setPassages((ps) => ps.filter((p) => p.id !== pid));
    setCounts((c) => ({ ...c, [rid]: (c[rid] ?? 1) - 1 }));
  }

  async function archive(rid: string) {
    const { error } = await supabase.from("reference_docs").update({ archived_at: new Date().toISOString() }).eq("id", rid);
    if (error) return setErr(errorText(error));
    toast("Reference archived. Past citations keep their text.");
    load();
  }

  return (
    <>
      <Band>
        <h1>Reference library</h1>
        <p className="band-sub">SOGs, standards and reports that training suggestions are checked against. A suggestion is "source checked" only when it quotes one of these passages word for word.</p>
        <form role="search" className="glass search-panel" style={{ marginTop: 18 }} onSubmit={search}>
          <label className="field grow">Search passages<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="water supply, RIT, mayday" /></label>
          <button type="submit" className="btn primary">Search</button>
        </form>
      </Band>
      <main className="wrap stack" style={{ paddingTop: 28, paddingBottom: 48, gap: 24 }}>
        {err && <p className="error" role="alert">{err}</p>}
        {hits && (
          <section className="card stack">
            <div className="spread"><h2>Search results</h2><button type="button" className="linkbtn" onClick={() => setHits(null)}>Clear</button></div>
            {!hits.length ? <p className="muted">No passages match.</p> : hits.map((h) => (
              <article key={h.id} className="ai">
                <p className="small"><strong>{h.title}</strong>{h.edition && ` (${h.edition})`} · {h.locator} · <span className="muted">{REF_TYPE_LABEL[h.ref_type]}</span></p>
                <p className="small soft pre" style={{ marginTop: 6 }}>{h.content}</p>
              </article>
            ))}
          </section>
        )}
        <section className="card stack">
          <h2>Sources</h2>
          {!docs ? <Loading /> : !docs.length ? (
            <div className="empty">No references yet.{admin ? " Add your SOGs, NFPA standards and NIOSH reports below." : " An admin adds them."}</div>
          ) : (
            <table className="data">
              <thead><tr><th>Title</th><th>Type</th><th>Edition</th><th>Passages</th><th /></tr></thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td><strong>{d.title}</strong>{d.publisher && <div className="tiny muted">{d.publisher}</div>}{d.source_url && <div className="tiny"><a href={d.source_url} target="_blank" rel="noopener noreferrer">Source link</a></div>}</td>
                    <td>{REF_TYPE_LABEL[d.ref_type]}</td>
                    <td>{d.edition ?? "—"}</td>
                    <td>{counts[d.id] ?? 0}</td>
                    <td><button type="button" className="btn small" onClick={() => openPassages(d.id)}>{openDoc === d.id ? "Close" : admin ? "Passages" : "Read"}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {openDoc && (
          <section className="card stack">
            <div className="spread">
              <h2>{docs?.find((d) => d.id === openDoc)?.title}</h2>
              {admin && <button type="button" className="btn small danger" onClick={() => archive(openDoc)}>Archive this reference</button>}
            </div>
            {!passages.length && <p className="muted">No passages yet.</p>}
            {passages.map((p) => (
              <article key={p.id} className="ai">
                <div className="spread"><p className="label">{p.locator}</p>{admin && <button type="button" className="linkbtn small" onClick={() => removePassage(p.id, openDoc)}>Remove</button>}</div>
                <p className="pre small" style={{ marginTop: 6 }}>{p.content}</p>
              </article>
            ))}
            {admin && (
              <form className="stack notice" onSubmit={(e) => addPassage(e, openDoc)}>
                <p className="label">Add a passage</p>
                <label className="field"><span className="req">Where it is</span><input type="text" maxLength={120} required value={np.locator} onChange={(e) => setNp({ ...np, locator: e.target.value })} placeholder="Section 4.2, p. 12" /></label>
                <label className="field"><span className="req">Exact text</span><textarea rows={5} maxLength={8000} required value={np.content} onChange={(e) => setNp({ ...np, content: e.target.value })} /></label>
                <p className="tiny muted">Paste the text exactly as published. Add only material your department has the right to use. Don't include names or other personal details from reports.</p>
                <div className="row"><button type="submit" className="btn primary">Add passage</button></div>
              </form>
            )}
          </section>
        )}
        {admin && (
          <section className="card stack">
            <h2>Add a reference</h2>
            <form className="stack" onSubmit={addDoc}>
              <div className="grid2">
                <label className="field"><span className="req">Title</span><input type="text" maxLength={300} required value={nd.title} onChange={(e) => setNd({ ...nd, title: e.target.value })} placeholder="SOG 301 — Structure fire operations" /></label>
                <label className="field">Publisher<input type="text" maxLength={200} value={nd.publisher} onChange={(e) => setNd({ ...nd, publisher: e.target.value })} placeholder="NFPA, NIOSH, your department" /></label>
                <label className="field">Edition or date<input type="text" maxLength={120} value={nd.edition} onChange={(e) => setNd({ ...nd, edition: e.target.value })} placeholder="2024 edition" /></label>
                <label className="field">Type
                  <select value={nd.ref_type} onChange={(e) => setNd({ ...nd, ref_type: e.target.value })}>
                    {Object.entries(REF_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
              </div>
              <label className="field">Link (https)<input type="url" maxLength={500} value={nd.source_url} onChange={(e) => setNd({ ...nd, source_url: e.target.value })} /></label>
              <div className="row"><button type="submit" className="btn primary">Add reference</button></div>
            </form>
          </section>
        )}
      </main>
      <Footer />
    </>
  );
}
