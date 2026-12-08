import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { errorText, supabase } from "../lib/supabase";
import { useApp } from "../lib/app";
import { crewView, loadReview, type ReviewData } from "../lib/review";
import { fmtDate, fmtDateTime, personName, roleTitle } from "../lib/util";
import { ReviewView } from "../components/ReviewView";
import { Footer, Loading } from "../components/Shell";

export function Decide() {
  const { id = "" } = useParams();
  const { member, members, settings, toast, reloadAttention } = useApp();
  const nav = useNavigate();
  const [data, setData] = useState<ReviewData | null | undefined>(undefined);
  const [comment, setComment] = useState("");
  const [flag, setFlag] = useState({ location: "", excerpt: "", reason: "" });
  const [showFlag, setShowFlag] = useState(false);
  const [busy, setBusy] = useState(false);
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
  if (!data || member?.role !== "deputy") {
    return <main className="wrap" style={{ padding: 48 }}><div className="empty">{err ?? "Only the final approver can open this page."} <Link to="/work">Back</Link></div></main>;
  }
  const i = data.incident;
  const v = crewView(data);
  const openFlags = data.flags.filter((f) => f.status === "open");
  const dismissed = data.flags.filter((f) => f.status === "dismissed");
  const screenedCurrent = !!i.screened_at && new Date(i.screened_at) >= new Date(i.content_updated_at);
  const unconfirmed = data.photos.filter((p) => !p.no_people_confirmed).length;
  const unvalidated = v.suggestions.filter((s) => !s.validated).length;
  const deputyTitle = roleTitle(settings, "deputy");
  const headings = settings?.headings ?? [];

  async function run(fn: () => PromiseLike<{ error: unknown }>, done: string, after?: () => void) {
    setBusy(true);
    setErr(null);
    const { error } = await fn();
    setBusy(false);
    if (error) return setErr(errorText(error));
    toast(done);
    reloadAttention();
    if (after) after();
    else reload();
  }

  const panel = (
    <section className="card" style={{ margin: "24px 0 4px" }} aria-labelledby="decide-h">
      <div className="cols" style={{ gap: 24 }}>
        <div className="col-main" style={{ gap: 14 }}>
          <div>
            <p className="label">Submitted by {personName(members.find((m) => m.user_id === i.created_by))} · {fmtDate(i.submitted_at)}</p>
            <h2 id="decide-h" style={{ marginTop: 6 }}>Your decision</h2>
          </div>
          <ul className="checks">
            <li>{screenedCurrent ? <span className="ok-mark">✓</span> : <span className="bad-mark">✕</span>} Sensitive-info check {screenedCurrent ? `passed · ${fmtDateTime(i.screened_at)}` : "is out of date"}</li>
            <li>{openFlags.length ? <span className="bad-mark">✕</span> : <span className="ok-mark">✓</span>} {openFlags.length} open flag{openFlags.length === 1 ? "" : "s"}</li>
            <li>{unconfirmed ? <span className="bad-mark">✕</span> : <span className="ok-mark">✓</span>} Photos confirmed: no patients shown</li>
            {unvalidated > 0 && <li><span className="warn-mark">!</span> {unvalidated} training suggestion{unvalidated === 1 ? "" : "s"} unvalidated — will show as a discussion point</li>}
            <li><span className="muted">·</span> {data.timeline.length} timeline events · {data.photos.length} photos · {v.interpretations.length} interpretations · {v.suggestions.length} drills</li>
          </ul>
          {dismissed.length > 0 && (
            <div className="notice warn small">
              <p className="label" style={{ marginBottom: 6 }}>Flags the BC dismissed — check their reasons</p>
              {dismissed.map((f) => <p key={f.id}>{f.location}: “{f.excerpt}” — {f.resolution_note}</p>)}
            </div>
          )}
          {err && <p className="error" role="alert">{err}</p>}
          <p className="tiny muted">You can't edit the BC's text. Any change after approval comes back here for approval again.</p>
        </div>
        <div className="col-side" style={{ gap: 12 }}>
          {i.status === "submitted" && (
            <button type="button" className="btn primary" disabled={busy || !!openFlags.length || !screenedCurrent}
              onClick={() => run(() => supabase.rpc("approve_review", { iid: i.id }), "Approved and published to crews.", () => nav(`/review/${i.id}`))}>
              Approve &amp; publish to crews
            </button>
          )}
          <label className="field">{i.status === "published" ? "Take down and return to the BC" : "Return to the BC with comments"}
            <textarea rows={3} maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What needs to change" />
          </label>
          <button type="button" className="btn" disabled={busy || comment.trim().length < 5}
            onClick={() => run(() => supabase.rpc("return_review", { iid: i.id, comment: comment.trim() }), "Returned to the BC.", () => nav("/work"))}>
            {i.status === "published" ? "Take down and return" : "Return for correction"}
          </button>
          {!showFlag ? (
            <button type="button" className="btn danger" onClick={() => setShowFlag(true)}>Flag sensitive info</button>
          ) : (
            <div className="stack notice" style={{ gap: 8 }}>
              <label className="field">Where
                <select value={flag.location} onChange={(e) => setFlag({ ...flag, location: e.target.value })}>
                  <option value="">Choose a section</option>
                  {["Title and description", ...headings.map((h) => h.title), "Photos"].map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              <label className="field">The words<input type="text" maxLength={500} value={flag.excerpt} onChange={(e) => setFlag({ ...flag, excerpt: e.target.value })} /></label>
              <label className="field">Why<input type="text" maxLength={500} value={flag.reason} onChange={(e) => setFlag({ ...flag, reason: e.target.value })} placeholder="Names a patient" /></label>
              <div className="row">
                <button type="button" className="btn small primary" disabled={busy || !flag.location}
                  onClick={() => run(() => supabase.rpc("raise_flag", { iid: i.id, loc: flag.location, excerpt: flag.excerpt, reason: flag.reason }), "Flag added. Approval is blocked until it's resolved.", () => { setShowFlag(false); setFlag({ location: "", excerpt: "", reason: "" }); reload(); })}>
                  Add flag
                </button>
                <button type="button" className="btn small" onClick={() => setShowFlag(false)}>Cancel</button>
              </div>
            </div>
          )}
          <p className="tiny muted">Approval is the {deputyTitle}'s alone, and can't override an open flag.</p>
        </div>
      </div>
    </section>
  );

  return (
    <>
      <ReviewView data={data} preview top={panel} />
      <Footer />
    </>
  );
}
