import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useApp } from "../lib/app";
import { errorText } from "../lib/supabase";
import { initials, personName, roleTitle } from "../lib/util";
import type { Role } from "../lib/types";

export function Shield({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l8 4v5c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V7z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

const Sun = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);
const Moon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
);
const Grid = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" />
    <rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" />
  </svg>
);
const Lines = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
  </svg>
);

// Shown on every page while demo mode is on, to everyone, so nobody forgets it.
function DemoBar() {
  const { member, settings, switchDemoRole, toast } = useApp();
  const [busy, setBusy] = useState(false);
  if (!member || !settings?.demo_mode) return null;

  async function change(role: Role) {
    setBusy(true);
    try {
      await switchDemoRole(role);
      toast(`You're now trying it as ${roleTitle(settings, role)}.`);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="demo-bar" role="note">
      <div className="wrap">
        <strong className="mono">DEMO MODE</strong>
        {member.is_demo ? (
          <>
            <span>Use made-up incidents only. Anyone with this site's address can get in.</span>
            <label className="demo-role">Trying it as
              <select value={member.role} disabled={busy} onChange={(e) => change(e.target.value as Role)}>
                {(["bc", "deputy", "crew"] as Role[]).map((r) => <option key={r} value={r}>{roleTitle(settings, r)}</option>)}
              </select>
            </label>
          </>
        ) : (
          <span>
            Anyone with this site's address can get in with Try it. Demo visitors only see each other's reviews.
            {member.is_admin ? <> <Link to="/settings#signin">Turn it off before loading real incidents.</Link></> : " Ask an admin to turn it off before real incidents are loaded."}
          </span>
        )}
      </div>
    </div>
  );
}

export function Header() {
  const { member, settings, attention, theme, setTheme, layout, setLayout, logoUrl, signOut } = useApp();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  useEffect(() => setOpen(false), [loc.pathname]);

  if (!member) return null;
  const writes = member.role === "bc" || member.role === "deputy" || member.is_admin;
  const needs = (attention.returned ?? 0) + (attention.waiting ?? 0);
  const onLibrary = loc.pathname === "/";

  return (
    <>
    <DemoBar />
    <header className="app-header">
      <div className="wrap">
        <Link to="/" className="brand">
          {logoUrl ? <img className="brand-logo" src={logoUrl} alt="" /> : <Shield />}
          <span className="brand-name">After-Action</span>
          <span className="brand-dept">{settings?.name}</span>
        </Link>
        <nav aria-label="Main" className="main-nav">
          <NavLink to="/" end>Library</NavLink>
          {writes && (
            <NavLink to="/work">
              My reviews
              {needs > 0 && (
                <span className="badge attn">
                  {needs}
                  <span className="sr-only"> waiting for you</span>
                </span>
              )}
            </NavLink>
          )}
          <NavLink to="/references">References</NavLink>
          {member.is_admin && <NavLink to="/settings">Settings</NavLink>}
        </nav>
        <div className="header-right">
          {onLibrary && (
            <div role="group" aria-label="Library layout" className="pill-group">
              <button type="button" aria-pressed={layout === "tiles"} aria-label="Tiles view" title="Tiles" onClick={() => setLayout("tiles")}><Grid /></button>
              <button type="button" aria-pressed={layout === "list"} aria-label="List view" title="List" onClick={() => setLayout("list")}><Lines /></button>
            </div>
          )}
          <div role="group" aria-label="Color mode" className="pill-group">
            <button type="button" aria-pressed={theme === "light"} aria-label="Light mode" onClick={() => setTheme("light")}><Sun /></button>
            <button type="button" aria-pressed={theme === "dark"} aria-label="Dark mode" onClick={() => setTheme("dark")}><Moon /></button>
          </div>
          <div className="menu" ref={menuRef}>
            <button type="button" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
              <span>{roleTitle(settings, member.role)} · {personName(member)}</span>
              <span className="avatar" aria-hidden="true">{initials(member.display_name, member.email)}</span>
            </button>
            {open && (
              <div className="menu-panel">
                <span className="tiny" style={{ padding: "8px 12px", color: "var(--header-muted)" }}>{member.is_demo ? "Demo account" : member.email}</span>
                {member.is_admin && <Link to="/settings">Settings</Link>}
                <button type="button" onClick={signOut}>Sign out</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
    </>
  );
}

export function Band({ children, tall = false }: { children: ReactNode; tall?: boolean }) {
  const { headerUrl } = useApp();
  return (
    <div className={`band${tall ? " band-tall" : ""}${headerUrl ? "" : " band-plain"}`}>
      {headerUrl && <img className="band-photo" src={headerUrl} alt="" />}
      <div className="band-fade" aria-hidden="true" />
      <div className="wrap band-inner">{children}</div>
      <div className="band-line" aria-hidden="true" />
    </div>
  );
}

export function Footer() {
  const { settings } = useApp();
  return (
    <footer className="foot wrap">
      {settings?.name} · Learning only — never used for discipline or ranking. · No patient information.
    </footer>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return <p className="muted" role="status" style={{ padding: "32px 0" }}>{label}</p>;
}
