import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useApp } from "../lib/app";
import { loadReview, type ReviewData } from "../lib/review";
import { ReviewView } from "../components/ReviewView";
import { Footer, Loading } from "../components/Shell";

export function Review() {
  const { id = "" } = useParams();
  const { member, reloadAttention } = useApp();
  const [data, setData] = useState<ReviewData | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setData(undefined);
    loadReview(id).then(async (d) => {
      setData(d);
      if (d?.incident.status === "published") {
        await supabase.from("reads").upsert({ incident_id: id }, { onConflict: "user_id,incident_id", ignoreDuplicates: true });
        reloadAttention();
      }
    }).catch((e) => {
      setErr(errorText(e));
      setData(null);
    });
  }, [id, reloadAttention]);

  if (data === undefined) return <main className="wrap"><Loading /></main>;
  if (!data) {
    return (
      <main className="wrap" style={{ padding: "48px 24px" }}>
        <div className="empty">{err ?? "This review doesn't exist or you don't have access to it."} <Link to="/">Back to the library</Link></div>
      </main>
    );
  }
  const i = data.incident;
  const canEdit = member?.role === "bc" && i.created_by === member.user_id && (i.status === "draft" || i.status === "returned");
  const canDecide = member?.role === "deputy" && i.status === "submitted";
  return (
    <>
      <ReviewView
        data={data}
        preview={i.status !== "published"}
        actions={<>
          {canEdit && <Link to={`/edit/${i.id}`} className="btn">Edit</Link>}
          {canDecide && <Link to={`/decide/${i.id}`} className="btn">Your decision</Link>}
        </>}
      />
      <Footer />
    </>
  );
}
