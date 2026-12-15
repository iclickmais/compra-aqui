// GET  /api/push?tenant=          -> { chavePublica }  (pública)
// POST /api/push { tenant, subscription }               (admin) subscrever
// DELETE /api/push?tenant=&endpoint=                    (admin) cancelar
const { lerCorpo, responder, metodoPermitido, tenantDe, exigirAdmin, exigirTenant } = require('./_lib/http');
const { guardarSub, apagarSub } = require('./_lib/push');

module.exports = async (req, res) => {
  if (!metodoPermitido(req, res, 'GET', 'POST', 'DELETE')) return;
  const tenant = tenantDe(req, {});
  if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });

  if (req.method === 'GET') {
    return responder(res, 200, { chavePublica: process.env.VAPID_PUBLIC_KEY || null });
  }
  if (!exigirAdmin(req, res)) return;
  if (!exigirTenant(req, res, tenant)) return;

  if (req.method === 'DELETE') {
    const endpoint = (req.query && req.query.endpoint) || '';
    if (!endpoint) return responder(res, 400, { error: 'Endpoint em falta' });
    await apagarSub(tenant, endpoint);
    return responder(res, 200, { ok: true });
  }

  const corpo = await lerCorpo(req);
  const s = corpo.subscription;
  if (!s || typeof s.endpoint !== 'string' || !/^https:\/\//.test(s.endpoint) || !s.keys || !s.keys.p256dh || !s.keys.auth) {
    return responder(res, 400, { error: 'Subscrição inválida' });
  }
  await guardarSub(tenant, s);
  return responder(res, 200, { ok: true });
};
