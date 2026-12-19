// ═══════════════════════════════════════════════════════════════
// api/send-whatsapp.js — Manda la liga de LiveTrack por WhatsApp desde el
// server de LaterWhats (Baileys), de servidor a servidor, igual que HEB Tasks
// (Tas-K/api/send-whatsapp.js). No abre la PWA de LaterWhats.
//
// Variables de entorno (Vercel → livetrack → Settings → Environment
// Variables), las MISMAS que ya tiene el proyecto tas-k:
//   LATERWHATS_URL   Base del server Baileys
//   LATERWHATS_KEY   Llave del server (cabecera x-api-key)
// Si faltan, responde 503 { configured:false } y la app cae a abrir el chat
// de WhatsApp como antes.
//
// Anti-abuso: el texto NO lo manda el cliente; aquí se arma con una plantilla
// fija (solo cambia el código de la liga y el nombre del destino), se valida
// el formato del código y del teléfono, y solo se aceptan peticiones con
// Origin de LiveTrack. La llave de LaterWhats nunca sale del servidor.
// ═══════════════════════════════════════════════════════════════

const LW = (process.env.LATERWHATS_URL || '').replace(/\/$/, '');
const LW_KEY = process.env.LATERWHATS_KEY || '';
const ALLOWED = (process.env.LIVETRACK_ALLOWED_ORIGIN || 'https://livetrack-pi.vercel.app')
  .split(',').map(s => s.trim()).filter(Boolean);
const APP_URL = process.env.LIVETRACK_PUBLIC_URL || 'https://livetrack-pi.vercel.app/';

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  let raw = '';
  for await (const ch of req) { raw += ch; if (raw.length > 4000) break; }
  try { return JSON.parse(raw || '{}'); } catch { return {}; }
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || '';
  if (origin && ALLOWED.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method === 'GET') return sendJson(res, 200, { ok: true, configured: !!(LW && LW_KEY) });
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Usa POST' });
  if (!ALLOWED.includes(origin)) return sendJson(res, 403, { ok: false, error: 'Origin no permitido' });
  if (!LW || !LW_KEY) return sendJson(res, 503, { ok: false, configured: false, error: 'LaterWhats no configurado' });

  const b = await readBody(req);
  let to = String(b.to || '').replace(/[^\d]/g, '');
  if (to.length === 10) to = '52' + to;
  if (to.length < 11 || to.length > 13) return sendJson(res, 400, { ok: false, error: 'Teléfono inválido' });
  const code = String(b.code || '').toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{12}$/.test(code)) return sendJson(res, 400, { ok: false, error: 'Código inválido' });
  const dest = String(b.dest || '').replace(/[\r\n*_~`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

  const link = APP_URL + '?v=' + code;
  const text = dest
    ? '📍 Te comparto mi ubicación en vivo. Llego a: *' + dest + '*\n\n' + link
    : '📍 Te comparto mi ubicación en vivo:\n\n' + link;

  try {
    const r = await fetch(LW + '/send-now', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': LW_KEY },
      body: JSON.stringify({ to, body: text, contactName: '' }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return sendJson(res, r.status === 503 ? 503 : 502,
      { ok: false, configured: true, desconectado: r.status === 503, error: data.error || ('HTTP ' + r.status) });
    if (!data.sent) return sendJson(res, 502, { ok: false, configured: true, error: (data.failed && data.failed[0] && data.failed[0].error) || 'No se pudo enviar' });
    return sendJson(res, 200, { ok: true });
  } catch (e) {
    return sendJson(res, 502, { ok: false, configured: true, error: 'Sin conexión con LaterWhats' });
  }
};
