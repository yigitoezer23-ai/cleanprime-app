// Legt einen neuen Mitarbeiter an (nur für den Chef).
// Braucht in Vercel die Umgebungsvariable SUPABASE_SERVICE_ROLE_KEY
// (Supabase: Project Settings -> API Keys -> secret key bzw. service_role).

const SB_URL = process.env.SUPABASE_URL || 'https://tflunjhdltyksbsuyrol.supabase.co';
const KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();

function adminHeaders(extra) {
  // Neue Schlüssel (sb_secret_...) nur als apikey senden, alte JWT-Schlüssel zusätzlich als Authorization
  const h = { apikey: KEY, 'Content-Type': 'application/json' };
  if (!KEY.startsWith('sb_')) h.Authorization = 'Bearer ' + KEY;
  return Object.assign(h, extra || {});
}
async function readJson(r) {
  const t = await r.text();
  try { return t ? JSON.parse(t) : null; } catch (e) { return { message: t }; }
}
function send(res, status, body) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).send(JSON.stringify(body));
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Nur POST erlaubt.' });
  if (!KEY) return send(res, 500, { error: 'In Vercel fehlt noch der Schlüssel SUPABASE_SERVICE_ROLE_KEY.' });

  // 1. Wer ruft auf? Muss ein angemeldeter Chef sein.
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return send(res, 401, { error: 'Nicht angemeldet.' });
  const ur = await fetch(SB_URL + '/auth/v1/user', { headers: { apikey: KEY, Authorization: 'Bearer ' + token } });
  if (!ur.ok) return send(res, 401, { error: 'Anmeldung abgelaufen. Bitte neu anmelden.' });
  const caller = await readJson(ur);
  const pr = await fetch(SB_URL + '/rest/v1/profiles?select=role,active&id=eq.' + encodeURIComponent(caller.id), { headers: adminHeaders() });
  const prof = (await readJson(pr)) || [];
  if (!pr.ok) {
    return send(res, 500, { error: 'Profil konnte nicht gelesen werden (HTTP ' + pr.status + '): ' + JSON.stringify(prof).slice(0, 200) });
  }
  if (!Array.isArray(prof) || !prof[0] || prof[0].role !== 'chef' || prof[0].active === false) {
    return send(res, 403, { error: 'Nur der Chef darf Mitarbeiter anlegen.' });
  }

  // 2. Eingaben prüfen
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!name) return send(res, 400, { error: 'Bitte einen Namen eingeben.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { error: 'Bitte eine gültige E-Mail-Adresse eingeben.' });
  if (password.length < 8) return send(res, 400, { error: 'Das Passwort braucht mindestens 8 Zeichen.' });

  // 3. Benutzer anlegen (E-Mail gleich bestätigt, damit sofortiges Einloggen klappt)
  const cr = await fetch(SB_URL + '/auth/v1/admin/users', {
    method: 'POST', headers: adminHeaders(),
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { name } })
  });
  const created = await readJson(cr);
  if (!cr.ok) {
    const msg = String((created && (created.msg || created.message || created.error_description || created.error)) || '');
    if (/already|registered|exists/i.test(msg)) return send(res, 409, { error: 'Diese E-Mail-Adresse ist schon vergeben.' });
    if (/password/i.test(msg)) return send(res, 400, { error: 'Das Passwort ist zu schwach. Bitte ein längeres wählen.' });
    return send(res, 500, { error: 'Anlegen fehlgeschlagen: ' + msg });
  }
  const id = created.id || (created.user && created.user.id);

  // 4. Profil anlegen bzw. ergänzen (falls die Datenbank es nicht schon automatisch macht)
  async function profileExists() {
    const r = await fetch(SB_URL + '/rest/v1/profiles?select=id&id=eq.' + id, { headers: adminHeaders() });
    const rows = (await readJson(r)) || [];
    return r.ok && rows.length > 0;
  }
  let ok = false, lastErr = '';
  if (await profileExists()) {
    const r = await fetch(SB_URL + '/rest/v1/profiles?id=eq.' + id, { method: 'PATCH', headers: adminHeaders(), body: JSON.stringify({ name, active: true }) });
    ok = r.ok; if (!ok) lastErr = JSON.stringify(await readJson(r));
  } else {
    const tries = [{ id, name, active: true }, { id, name, active: true, role: 'mitarbeiter' }, { id, name, active: true, role: 'staff' }];
    for (const row of tries) {
      const r = await fetch(SB_URL + '/rest/v1/profiles', { method: 'POST', headers: adminHeaders({ Prefer: 'return=minimal' }), body: JSON.stringify(row) });
      if (r.ok) { ok = true; break; }
      lastErr = JSON.stringify(await readJson(r));
      if (await profileExists()) {
        const r2 = await fetch(SB_URL + '/rest/v1/profiles?id=eq.' + id, { method: 'PATCH', headers: adminHeaders(), body: JSON.stringify({ name, active: true }) });
        ok = r2.ok; break;
      }
    }
  }
  if (!ok) {
    // Aufräumen, damit kein halber Benutzer übrig bleibt
    await fetch(SB_URL + '/auth/v1/admin/users/' + id, { method: 'DELETE', headers: adminHeaders() });
    return send(res, 500, { error: 'Profil konnte nicht angelegt werden: ' + lastErr });
  }

  return send(res, 200, { ok: true, id, name, email });
};
