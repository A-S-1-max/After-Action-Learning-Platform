"""Renders the app on made-up sample data and saves the README screenshots.

Usage (needs Python with Playwright: pip install playwright && playwright install chromium):
  VITE_SUPABASE_URL=https://demo-check.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_sample \
    VITE_SIGN_IN_PROVIDERS=azure npx vite build --outDir /tmp/aalp-sample
  cd scripts/screenshots && python3 harness.py /tmp/aalp-sample ../../docs/screenshots

The app is built against https://demo-check.supabase.co; every request to that
address is answered here from sample_data.py, so nothing real is contacted.
"""
import asyncio, base64, functools, http.server, json, os, sys, threading, time
from urllib.parse import urlparse, parse_qsl, unquote
from playwright.async_api import async_playwright
import sample_data as S

DIST, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
API = "https://demo-check.supabase.co"
STORAGE_KEY = "sb-demo-check-auth-token"


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send_head(self):
        path = self.translate_path(self.path.split("?")[0])
        if not os.path.isfile(path):
            self.path = "/index.html"
        return super().send_head()


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 4174), functools.partial(Handler, directory=DIST))
threading.Thread(target=srv.serve_forever, daemon=True).start()
SITE = "http://127.0.0.1:4174"


def b64(d):
    return base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")


def session_for(uid):
    m = next(x for x in S.MEMBERS if x["user_id"] == uid)
    exp = int(time.time()) + 86400
    user = {"id": uid, "aud": "authenticated", "role": "authenticated", "email": m["email"], "is_anonymous": False,
            "app_metadata": {"provider": "azure"}, "user_metadata": {}, "created_at": "2026-10-01T12:00:00Z"}
    token = b64({"alg": "HS256", "typ": "JWT"}) + "." + b64({"sub": uid, "role": "authenticated", "exp": exp, "aud": "authenticated"}) + ".sig"
    return {"access_token": token, "token_type": "bearer", "expires_in": 86400, "expires_at": exp, "refresh_token": "sample", "user": user}


def apply_filters(rows, params):
    out = rows
    for k, v in params:
        if k in ("select", "order", "limit", "offset", "on_conflict", "columns", "or"):
            continue
        v = unquote(v)
        if v.startswith("eq."):
            val = v[3:]
            out = [r for r in out if str(r.get(k)).lower() == val.lower() or (val in ("true", "false") and r.get(k) == (val == "true"))]
        elif v.startswith("neq."):
            val = v[4:]
            out = [r for r in out if str(r.get(k)) != val]
        elif v.startswith("in.("):
            vals = [x.strip('"') for x in v[4:-1].split(",")]
            out = [r for r in out if str(r.get(k)) in vals]
        elif v == "is.null":
            out = [r for r in out if r.get(k) is None]
        elif v == "not.is.null":
            out = [r for r in out if r.get(k) is not None]
    lim = dict(params).get("limit")
    return out[: int(lim)] if lim else out


def make_router(persona):
    me = next(x for x in S.MEMBERS if x["user_id"] == persona)

    async def route(r):
        req = r.request
        u = urlparse(req.url)
        path, params = u.path, parse_qsl(u.query, keep_blank_values=True)
        accept = req.headers.get("accept", "")
        js = lambda body, status=200, headers=None: r.fulfill(status=status, body=json.dumps(body), headers={"content-type": "application/json", "access-control-allow-origin": "*", **(headers or {})})
        if req.method == "OPTIONS":
            return await r.fulfill(status=204, headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"})
        if path == "/auth/v1/settings":
            return await js({"external": {"anonymous_users": True, "azure": True, "email": True, "google": False}, "disable_signup": False})
        if path.startswith("/auth/v1/user"):
            return await js(session_for(persona)["user"])
        if path.startswith("/auth/v1/token"):
            return await js(session_for(persona))
        if path.startswith("/storage/v1/"):
            return await js([])
        if path.startswith("/functions/v1/aalp-ai"):
            return await js({"provider": "anthropic", "configured": True, "model": "claude-sonnet-5-5", "problem": None,
                             "monthly_budget_usd": 10, "spent_this_month_usd": 1.84, "hourly_limit_per_user": 30})
        if path.startswith("/rest/v1/rpc/"):
            fn = path.rsplit("/", 1)[1]
            answers = {
                "accept_invite": me["role"], "is_admin": me["is_admin"], "demo_open": True,
                "my_attention": {"unread": 1, "returned": 0, "waiting": 1 if me["role"] == "deputy" else 0},
                "search_passages": [{**p, "title": next(d["title"] for d in S.REFERENCE_DOCS if d["id"] == p["reference_id"]),
                                     "edition": "Sample, 2026", "rank": 0.5} for p in S.PASSAGES],
            }
            return await js(answers.get(fn))
        if path.startswith("/rest/v1/"):
            table = path.split("/rest/v1/", 1)[1]
            if req.method in ("POST", "PATCH", "DELETE"):
                return await js([], 201)
            rows = S.library_rows() if table == "library" else S.DB.get(table, [])
            rows = apply_filters(rows, params)
            if req.method == "HEAD":
                return await r.fulfill(status=200, headers={"content-range": f"0-{max(len(rows) - 1, 0)}/{len(rows)}", "access-control-allow-origin": "*", "access-control-expose-headers": "content-range"})
            if "vnd.pgrst.object" in accept:
                if rows:
                    return await js(rows[0])
                return await js({"code": "PGRST116", "details": "The result contains 0 rows", "hint": None, "message": "No rows"}, 406)
            return await js(rows, headers={"content-range": f"0-{max(len(rows) - 1, 0)}/{len(rows)}"})
        return await r.fulfill(status=404, body="")

    return route


async def shot(browser, name, url, persona=None, full=False, before=None, viewport=(1360, 880), wait_text=None, layout="tiles"):
    ctx = await browser.new_context(viewport={"width": viewport[0], "height": viewport[1]}, device_scale_factor=1.5)
    page = await ctx.new_page()
    if persona:
        await page.add_init_script(f"localStorage.setItem({json.dumps(STORAGE_KEY)}, {json.dumps(json.dumps(session_for(persona)))});")
    await page.add_init_script(f"localStorage.setItem('aalp-layout', {json.dumps(layout)});")
    await page.route(API + "/**", make_router(persona or S.U_BC))
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    await page.goto(SITE + url, wait_until="networkidle")
    if wait_text:
        await page.wait_for_selector(f"text={wait_text}", timeout=15000)
    if before:
        await before(page)
    await page.wait_for_timeout(800)
    await page.screenshot(path=os.path.join(OUT, name), full_page=full)
    body = await page.inner_text("body")
    await ctx.close()
    print(f"{name}: {'Your Department' in body or name.startswith('01')} errors={errors[:3]}")
    return body


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()

        def go(step=None, heading=None):
            async def run(page):
                if step:
                    await page.get_by_role("button", name=step, exact=False).first.click()
                    await page.wait_for_timeout(600)
                if heading:
                    await page.evaluate("""(h) => {
                        const el = [...document.querySelectorAll('h2')].find(x => x.textContent.trim().toLowerCase() === h.toLowerCase());
                        if (el) { el.scrollIntoView({block: 'start'}); window.scrollBy(0, -110); }
                    }""", heading)
                    await page.wait_for_timeout(400)
            return run

        await shot(b, "01-sign-in.png", "/", wait_text="Try it. No account needed.", viewport=(1040, 900))
        await shot(b, "02-library.png", "/", S.U_BC, wait_text="Two-story house fire", layout="list")
        await shot(b, "03-review.png", f"/review/{S.A}", S.U_BC, full=True, wait_text="Out-of-sight hydrant drill")
        await shot(b, "04-editor-questions.png", f"/edit/{S.D}", S.U_BC, before=go(heading="Guided questions"), wait_text="Commercial kitchen fire")
        await shot(b, "05-editor-timeline.png", f"/edit/{S.D}", S.U_BC, before=go("CAD & timeline", "Timeline"), wait_text="Commercial kitchen fire")
        await shot(b, "06-safety-check.png", f"/edit/{S.D}", S.U_BC, before=go("Check & submit", "Sensitive-information check"), wait_text="Commercial kitchen fire")
        await shot(b, "07-approve.png", f"/decide/{S.E}", S.U_DEP, wait_text="Fuel spill")
        await shot(b, "08-settings.png", "/settings#questions", S.U_BC, wait_text="Guided questions")
        async def to_list(page):
            await page.evaluate("""() => {
                const el = [...document.querySelectorAll('*')].find(x => x.children.length === 0 && x.textContent.trim().startsWith('Two-story house fire'));
                if (el) { el.scrollIntoView({block: 'start'}); window.scrollBy(0, -330); }
            }""")
            await page.wait_for_timeout(400)
        await shot(b, "09-library-phone.png", "/", S.U_BC, viewport=(390, 844), wait_text="Two-story house fire", layout="list", before=to_list)
        await b.close()

asyncio.run(main())
