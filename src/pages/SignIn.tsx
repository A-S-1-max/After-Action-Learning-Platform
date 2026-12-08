import { useEffect, useState } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useApp } from "../lib/app";
import { Shield } from "../components/Shell";
import type { Role } from "../lib/types";

// Which sign-in buttons to show is a build setting, because department settings
// are only readable after sign-in. Values: google, azure (Microsoft), email
// (one-time link), password (testing only: email + password, no email sent).
const PROVIDERS = String(import.meta.env.VITE_SIGN_IN_PROVIDERS ?? "google,azure")
  .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="signin">
      <div className="band">
        <div className="band-fade" aria-hidden="true" />
        <div className="wrap band-inner" style={{ width: "100%" }}>
          <div className="row" style={{ marginBottom: 20 }}>
            <Shield size={34} />
            <span className="brand-name" style={{ fontSize: 26 }}>After-Action</span>
          </div>
          {children}
        </div>
      </div>
      <div className="band-line" aria-hidden="true" />
    </div>
  );
}

// Only show buttons for providers that are actually switched on in Supabase,
// so nobody lands on a raw "provider is not enabled" error page. "Try it" shows
// only when demo mode is on in the database AND Supabase allows anonymous
// sign-ins AND new sign-ups (Supabase counts a demo visitor as a sign-up).
function useSignInOptions(): { enabled: string[]; demo: boolean } | null {
  const [opts, setOpts] = useState<{ enabled: string[]; demo: boolean } | null>(null);
  useEffect(() => {
    const url = import.meta.env.VITE_SUPABASE_URL as string;
    const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
    const settings = fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })
      .then((r) => r.json())
      .then((s): Record<string, boolean> => ({ ...((s?.external ?? {}) as Record<string, boolean>), signups_open: s?.disable_signup !== true }))
      .catch(() => null);
    const demoOpen = Promise.resolve(supabase.rpc("demo_open"))
      .then(({ data, error }) => !error && data === true)
      .catch(() => false);
    Promise.all([settings, demoOpen]).then(([ext, open]) => {
      setOpts({
        enabled: ext ? PROVIDERS.filter((p) => ext[p === "password" ? "email" : p] === true) : PROVIDERS,
        demo: !!ext?.anonymous_users && !!ext?.signups_open && open,
      });
    });
  }, []);
  return opts;
}

const DEMO_ROLES: [Role, string, string][] = [
  ["bc", "Battalion Chief", "Write a review: questions, timeline, safety check, submit"],
  ["deputy", "Deputy Chief", "Give final approval or return a review"],
  ["crew", "Crew member", "Read approved reviews in the library"],
];

function TryIt() {
  const { startDemo } = useApp();
  const [role, setRole] = useState<Role>("bc");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function go() {
    setErr(null);
    setBusy(true);
    try {
      await startDemo(role);
    } catch (e) {
      setErr(/rate limit|too many/i.test(errorText(e)) ? "Too many demo visits from this network in the last hour. Try again later." : errorText(e));
      setBusy(false);
    }
  }

  return (
    <div className="glass signin-card" style={{ marginTop: 24 }}>
      <p className="mono tiny" style={{ color: "#f2a93b", margin: 0 }}>DEMO MODE</p>
      <p style={{ color: "#e8eaed", fontWeight: 600, margin: 0 }}>Try it. No account needed.</p>
      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8 }}>
        <legend className="small" style={{ color: "#c4cad1", marginBottom: 8 }}>Start as</legend>
        {DEMO_ROLES.map(([k, title, desc]) => (
          <label key={k} className="check" style={{ color: "#e8eaed", alignItems: "flex-start" }}>
            <input type="radio" name="demo-role" checked={role === k} onChange={() => setRole(k)} />
            <span><strong>{title}</strong><br /><span className="tiny" style={{ color: "#9aa3ad" }}>{desc}</span></span>
          </label>
        ))}
      </fieldset>
      <button type="button" className="btn primary" disabled={busy} onClick={go}>{busy ? "Starting…" : "Try it"}</button>
      {err && <p role="alert" style={{ color: "#ffb4a9" }}>{err}</p>}
      <p className="tiny" style={{ color: "#9aa3ad", margin: 0 }}>
        Anyone with this site's address can get in this way, so use made-up incidents only. Demo visitors can't upload photos or use AI,
        and only see reviews other demo visitors wrote. You can switch roles from the banner at the top.
      </p>
    </div>
  );
}

export function SignIn() {
  const { signInNotice } = useApp();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const opts = useSignInOptions();
  const enabled = opts?.enabled ?? null;
  const demo = !!opts?.demo;
  const redirectTo = window.location.origin;
  const has = (p: string) => !!enabled?.includes(p);

  async function oauth(provider: "google" | "azure") {
    setErr(null);
    setBusy(true);
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo, scopes: provider === "azure" ? "email openid profile" : undefined },
    });
    if (error) {
      setErr(errorText(error));
      setBusy(false);
    }
  }

  async function passwordSignIn(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    setBusy(false);
    setPassword("");
    if (error) setErr(/invalid/i.test(error.message) ? "That email and password don't match." : errorText(error));
  }

  async function emailLink(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { emailRedirectTo: redirectTo } });
    setBusy(false);
    if (error) setErr(errorText(error));
    else setMsg("Check your email for a sign-in link. Open it in this same browser. It works once and expires soon.");
  }

  return (
    <Frame>
      <h1>Incident library</h1>
      <p className="band-sub">After-action reviews your department has approved for crews. Learning only — never used for discipline or ranking.</p>
      {demo && <TryIt />}
      {signInNotice && !msg && demo && !enabled?.length && <p role="alert" style={{ color: "#ffb4a9", marginTop: 16 }}>{signInNotice}</p>}
      {(!demo || !!enabled?.length) && (
      <div className="glass signin-card" style={{ marginTop: 24 }}>
        <p style={{ color: "#e8eaed", fontWeight: 600 }}>{demo ? "Or sign in with your department account" : "Sign in with your department account"}</p>
        {signInNotice && !msg && <p role="alert" style={{ color: "#ffb4a9", border: "1px solid #6b2a24", borderRadius: 6, padding: "10px 12px" }}>{signInNotice}</p>}
        {has("azure") && (
          <button type="button" className="btn primary" disabled={busy} onClick={() => oauth("azure")}>Sign in with Microsoft</button>
        )}
        {has("google") && (
          <button type="button" className={`btn${has("azure") ? "" : " primary"}`} disabled={busy} onClick={() => oauth("google")}>Sign in with Google</button>
        )}
        {has("password") && (
          <form onSubmit={passwordSignIn} className="stack" style={{ gap: 10 }}>
            <p className="mono tiny" style={{ color: "#f2a93b" }}>TESTING SIGN-IN · turned off before launch</p>
            <label className="field">Email
              <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="field">Password
              <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <button type="submit" className="btn primary" disabled={busy || !email || !password}>Sign in</button>
          </form>
        )}
        {has("email") && (
          <form onSubmit={emailLink} className="stack" style={{ gap: 10 }}>
            <label className="field">{has("google") || has("azure") ? "Or get a one-time link by email" : "Get a one-time sign-in link by email"}
              <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <button type="submit" className={`btn${has("google") || has("azure") ? "" : " primary"}`} disabled={busy || !email}>Email me a sign-in link</button>
          </form>
        )}
        {enabled && !enabled.length && <p style={{ color: "#e8eaed" }}>Sign-in isn't switched on yet. Your admin turns it on in Supabase (see the setup guide).</p>}
        {msg && <p role="status" style={{ color: "#7fd3a0" }}>{msg}</p>}
        {err && <p role="alert" style={{ color: "#ffb4a9" }}>{err}</p>}
        <p className="tiny" style={{ color: "#9aa3ad" }}>Only people your department has invited can get in. No separate password.</p>
      </div>
      )}
    </Frame>
  );
}

export function NotInvited() {
  const { session, signOut } = useApp();
  return (
    <Frame>
      <h1>Not invited yet</h1>
      <p className="band-sub">
        You're signed in as <strong>{session?.user.email}</strong>, but this address hasn't been invited. Ask your department's admin to invite it, then sign in again.
      </p>
      <div className="row" style={{ marginTop: 24 }}>
        <button type="button" className="btn primary" onClick={signOut}>Sign out</button>
      </div>
    </Frame>
  );
}

export function NotConfigured() {
  return (
    <Frame>
      <h1>Setup needed</h1>
      <p className="band-sub">This copy of the platform isn't connected to a database yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in the hosting settings, then deploy again. See docs/SETUP.md.</p>
    </Frame>
  );
}

export function LoadFailed({ message }: { message: string }) {
  const { signOut } = useApp();
  return (
    <Frame>
      <h1>Couldn't load your account</h1>
      <p className="band-sub">{message}</p>
      <div className="row" style={{ marginTop: 24 }}>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>Try again</button>
        <button type="button" className="btn" onClick={signOut}>Sign out</button>
      </div>
    </Frame>
  );
}
