const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function renderLoginPage(opts: { pending: string; clientName?: string; error?: string; email?: string }) {
  const who = opts.clientName ? `<strong>${esc(opts.clientName)}</strong> wants` : "An app wants";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Sign in</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f5f2; --card:#fff; --fg:#1d1b18; --muted:#6b665e; --line:#d9d5cc; --accent:#7a2e1d; --err:#b3261e; }
  @media (prefers-color-scheme: dark) { :root { --bg:#16140f; --card:#211e18; --fg:#f0ece3; --muted:#a39d90; --line:#3a352b; --accent:#d98a6c; --err:#f2b8b5; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; padding:16px; background:var(--bg); color:var(--fg); font:16px/1.5 system-ui, sans-serif; }
  main { width:100%; max-width:380px; background:var(--card); border:1px solid var(--line); border-radius:12px; padding:28px 24px; }
  h1 { margin:0 0 4px; font-size:1.4rem; }
  p { margin:0 0 20px; color:var(--muted); }
  label { display:block; margin:14px 0 4px; font-size:.9rem; }
  input { width:100%; padding:10px 12px; font:inherit; color:inherit; background:transparent; border:1px solid var(--line); border-radius:8px; }
  input:focus-visible, button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  button { width:100%; margin-top:22px; padding:11px; font:inherit; font-weight:600; color:#fff; background:var(--accent); border:0; border-radius:8px; cursor:pointer; }
  .err { margin:0 0 12px; padding:10px 12px; color:var(--err); border:1px solid var(--err); border-radius:8px; font-size:.9rem; }
</style>
</head>
<body>
<main>
  <h1>Sign in</h1>
  <p>${who} access to your campaign.</p>
  ${opts.error ? `<div class="err" role="alert">${esc(opts.error)}</div>` : ""}
  <form method="post" action="/login">
    <input type="hidden" name="pending" value="${esc(opts.pending)}">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" autocomplete="username" required autofocus value="${esc(opts.email ?? "")}">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    <button type="submit">Sign in</button>
  </form>
</main>
</body>
</html>`;
}

export function renderErrorPage(message: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Sign in</title></head><body style="font:16px system-ui;max-width:420px;margin:15vh auto;padding:0 16px"><h1>Sign in failed</h1><p>${esc(message)}</p></body></html>`;
}
