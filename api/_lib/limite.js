// Limite simples de pedidos por IP, por instância da função (best-effort).
// Em produção deve ser complementado com o Vercel Firewall / rate limit.
const janelas = new Map();

function ipDe(req) {
  const h = (req && req.headers) || {};
  const f = String(h['x-forwarded-for'] || h['x-real-ip'] || '').split(',')[0].trim();
  return f || 'local';
}

function limitar(req, res, { rota, max = 30, minutos = 10 } = {}) {
  const agora = Date.now();
  const chave = rota + ':' + ipDe(req);
  let j = janelas.get(chave);
  if (!j || agora >= j.fim) { j = { n: 0, fim: agora + minutos * 60000 }; janelas.set(chave, j); }
  j.n += 1;
  if (janelas.size > 5000) janelas.clear();
  if (j.n <= max) return true;
  res.statusCode = 429;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Retry-After', String(Math.ceil((j.fim - agora) / 1000)));
  res.end(JSON.stringify({ error: 'Demasiados pedidos. Tenta daqui a pouco.' }));
  return false;
}

module.exports = { limitar, ipDe };
