import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./styles.css";
import { AppProvider, useApp } from "./lib/app";
import { configured } from "./lib/supabase";
import { Header, Loading } from "./components/Shell";
import { LoadFailed, NotConfigured, NotInvited, SignIn } from "./pages/SignIn";
import { Library } from "./pages/Library";
import { Review } from "./pages/Review";
import { MyReviews } from "./pages/MyReviews";
import { Editor } from "./pages/Editor";
import { Decide } from "./pages/Decide";
import { References } from "./pages/References";
import { Settings } from "./pages/Settings";

function Gate() {
  const { ready, session, member, notInvited, loadError } = useApp();
  if (!configured) return <NotConfigured />;
  if (!ready) return <main className="wrap"><Loading /></main>;
  if (!session) return <SignIn />;
  if (loadError) return <LoadFailed message={loadError} />;
  if (notInvited || !member) return <NotInvited />;
  const writes = member.role !== "crew" || member.is_admin;
  return (
    <>
      <a href="#content" className="sr-only">Skip to content</a>
      <Header />
      <div id="content">
        <Routes>
          <Route path="/" element={<Library />} />
          <Route path="/review/:id" element={<Review />} />
          <Route path="/references" element={<References />} />
          {writes && <Route path="/work" element={<MyReviews />} />}
          {member.role === "bc" && <Route path="/edit/:id" element={<Editor />} />}
          {member.role === "deputy" && <Route path="/decide/:id" element={<Decide />} />}
          {member.is_admin && <Route path="/settings" element={<Settings />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AppProvider>
        <Gate />
      </AppProvider>
    </BrowserRouter>
  </StrictMode>,
);
