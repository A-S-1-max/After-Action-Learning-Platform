import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useApp } from "../lib/app";
import { fmtDate, personName, roleTitle, tagTone } from "../lib/util";
import { Band, Footer, Loading } from "../components/Shell";
import type { Incident } from "../lib/types";

const LABEL: Record<string, string> = { draft: "Draft", submitted: "Submitted", returned: "Returned to you", published: "Published" };

export function MyReviews() {
  const { member, settings, members, reloadAttention } = useApp();
  const nav = useNavigate();
  const [rows, setRows] = useState<Incident[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    reloadAttention();
    (async () => {
      const { data, error } = await supabase.from("incidents").select("*").is("archived_at", null).neq("status", "published").order("updated_at", { ascending: false });
      if (error) setErr(errorText(error));
      const mine = await supabase.from("incidents").select("*").eq("status", "published").eq("created_by", member!.user_id).order("published_at", { ascending: false }).limit(20);
      setRows([...(data ?? []), ...(mine.data ?? [])] as Incident[]);
    })();
  }, [member, reloadAttention]);

  async function create() {
    setCreating(true);
    const type = settings?.incident_types?.[0] ?? "Other";
    const { data, error } = await supabase.from("incidents").insert({ title: "New incident review", incident_type: type }).select("id").single();
    setCreating(false);
    if (error) {
      setErr(errorText(error));
      return;
    }
    nav(`/edit/${data.id}`);
  }

  if (!member) return null;
  const isBc = member.role === "bc";
  const isDeputy = member.role === "deputy";
  const list = rows ?? [];
  const mine = list.filter((r) => r.created_by === member.user_id);
  const waiting = list.filter((r) => r.status === "submitted" && r.created_by !== member.user_id);
  const returnedOthers = list.filter((r) => r.status === "returned" && r.created_by !== member.user_id);
  const othersDrafts = list.filter((r) => r.status === "draft" && r.created_by !== member.user_id);

  const Row = ({ r, to }: { r: Incident; to: string }) => (
    <li className="list-row" style={{ gridTemplateColumns: "140px minmax(0,1fr) auto" }}>
      <span className="mono small muted">{fmtDate(r.occurred_on) !== "—" ? fmtDate(r.occurred_on) : fmtDate(r.created_at)}</span>
      <span>
        <span className="row" style={{ gap: 8 }}>
          <span className={`tag tone-${tagTone(r.incident_type)}`}>{r.incident_type}</span>
          <strong>{r.title}</strong>
        </span>
        <span className="small muted" style={{ display: "block", marginTop: 4 }}>
          {LABEL[r.status]}
          {r.created_by !== member.user_id && ` · ${personName(members.find((m) => m.user_id === r.created_by))}`}
          {r.status === "returned" && r.return_comment && ` · “${r.return_comment}”`}
        </span>
      </span>
      <Link to={to} className={`btn${r.status === "returned" || (isDeputy && r.status === "submitted") ? " primary" : ""}`}>
        {r.status === "draft" || r.status === "returned" ? (r.created_by === member.user_id ? "Continue" : "View") : isDeputy && r.status === "submitted" ? "Review" : "Open"}
      </Link>
    </li>
  );

  return (
    <>
      <Band>
        <div className="spread" style={{ alignItems: "flex-end" }}>
          <div>
            <p className="eyebrow">{roleTitle(settings, member.role)}</p>
            <h1>My reviews</h1>
            <p className="band-sub">{isDeputy ? "Reviews waiting for your approval, and reviews you've sent back." : "Your drafts, reviews waiting for approval, and anything returned to you."}</p>
          </div>
          {isBc && <button type="button" className="btn primary" disabled={creating} onClick={create}>{creating ? "Starting…" : "Start a new review"}</button>}
        </div>
      </Band>
      <main className="wrap stack" style={{ paddingTop: 28, paddingBottom: 48, gap: 28 }}>
        {err && <p className="error" role="alert">{err}</p>}
        {!rows ? <Loading /> : (
          <>
            {isDeputy && (
              <section className="stack" style={{ gap: 10 }}>
                <h2 className="h3">Waiting for you</h2>
                {waiting.length ? <ul className="list">{waiting.map((r) => <Row key={r.id} r={r} to={`/decide/${r.id}`} />)}</ul> : <div className="empty">Nothing waiting.</div>}
                {returnedOthers.length > 0 && (
                  <>
                    <h2 className="h3" style={{ marginTop: 12 }}>Returned to the author</h2>
                    <ul className="list">{returnedOthers.map((r) => <Row key={r.id} r={r} to={`/review/${r.id}`} />)}</ul>
                  </>
                )}
              </section>
            )}
            {(isBc || mine.length > 0) && (
              <section className="stack" style={{ gap: 10 }}>
                <h2 className="h3">{isDeputy ? "Written by you" : "Your reviews"}</h2>
                {mine.length ? (
                  <ul className="list">{mine.map((r) => <Row key={r.id} r={r} to={r.status === "draft" || r.status === "returned" ? `/edit/${r.id}` : `/review/${r.id}`} />)}</ul>
                ) : <div className="empty">No reviews yet. Start one after an incident you want crews to learn from.</div>}
              </section>
            )}
            {member.is_admin && othersDrafts.length > 0 && (
              <section className="stack" style={{ gap: 10 }}>
                <h2 className="h3">Other drafts (admin view)</h2>
                <ul className="list">{othersDrafts.map((r) => <Row key={r.id} r={r} to={`/review/${r.id}`} />)}</ul>
              </section>
            )}
          </>
        )}
      </main>
      <Footer />
    </>
  );
}
