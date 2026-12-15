// Utilitários comuns das funções serverless.
const { clienteDe, verificarToken, tokenDoPedido } = require('./auth');

function lerCorpo(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  if (typeof req.body === 'string') {
    try { return Promise.resolve(JSON.parse(req.body || '{}')); } catch { return Promise.resolve({}); }
  }
  return new Promise(resolve => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

function responder(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
  return res;
}

function metodoPermitido(req, res, ...metodos) {
  if (metodos.includes(req.method)) return true;
  res.setHeader('Allow', metodos.join(', '));
  responder(res, 405, { error: 'Método não permitido' });
  return false;
}

function tenantDe(req, corpo) {
  const q = (req.query && req.query.tenant) || (corpo && corpo.tenant) || 'compraaqui';
  const t = String(q).trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,39}$/.test(t) ? t : null;
}

function exigirAdmin(req, res) {
  if (!process.env.APP_SECRET || !process.env.ADMIN_PASSWORD) {
    responder(res, 503, { error: 'Servidor sem APP_SECRET/ADMIN_PASSWORD configurados' });
    return false;
  }
  if (!verificarToken(tokenDoPedido(req))) {
    responder(res, 401, { error: 'Sem autorização' });
    return false;
  }
  return true;
}

// Exige um token válido de um membro com um destes papéis.
function exigirPapel(req, res, papeis) {
  if (!exigirAdmin(req, res)) return false;
  const c = clienteDe(req);
  if (!c || !papeis.includes(c.papel)) {
    responder(res, 403, { error: 'Sem permissão para esta ação' });
    return false;
  }
  return true;
}

// Um master é da plataforma (pode gerir qualquer loja); os restantes
// membros só podem agir na loja do próprio token.
function exigirTenant(req, res, tenant) {
  const c = clienteDe(req);
  if (!c) { responder(res, 401, { error: 'Sem autorização' }); return false; }
  if (c.papel === 'master') return true;
  if (c.tenant && c.tenant !== tenant) { responder(res, 403, { error: 'Sem acesso a esta loja' }); return false; }
  return true;
}

module.exports = { lerCorpo, responder, metodoPermitido, tenantDe, exigirAdmin, exigirPapel, exigirTenant };
