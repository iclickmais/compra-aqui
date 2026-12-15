// Autenticação do painel: chave de administração ou conta da equipa -> token HMAC.
const crypto = require('crypto');

function segredo() {
  return process.env.APP_SECRET || '';
}
function assinar(payload) {
  return crypto.createHmac('sha256', segredo()).update(payload).digest('base64url');
}
function criarToken(extra = {}, dias = 30) {
  if (!segredo()) throw new Error('APP_SECRET não configurado');
  const payload = Buffer.from(JSON.stringify({ ...extra, exp: Date.now() + dias * 86400000 })).toString('base64url');
  return payload + '.' + assinar(payload);
}
// Devolve o conteúdo do token (ou null se inválido/expirado).
function verificarToken(token) {
  if (!segredo() || !token || token.indexOf('.') < 0) return null;
  const [payload, sig] = token.split('.');
  const esperado = assinar(payload);
  if (!sig || sig.length !== esperado.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(esperado))) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof p.exp === 'number' && p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}
function clienteDe(req) {
  const p = verificarToken(tokenDoPedido(req));
  if (!p) return null;
  return { ...p, papel: p.papel || 'master' };
}
function senhaCorreta(senha) {
  const chave = process.env.ADMIN_PASSWORD || '';
  if (!chave) return false;
  const a = crypto.createHash('sha256').update(String(senha || '')).digest();
  const b = crypto.createHash('sha256').update(chave).digest();
  return crypto.timingSafeEqual(a, b);
}
function hashSenha(senha, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  return { salt: s, hash: crypto.scryptSync(String(senha), s, 32).toString('hex') };
}
function senhaConfere(senha, salt, hash) {
  if (!senha || !salt || !hash) return false;
  const h = crypto.scryptSync(String(senha), salt, 32);
  const alvo = Buffer.from(hash, 'hex');
  return h.length === alvo.length && crypto.timingSafeEqual(h, alvo);
}
function tokenDoPedido(req) {
  const h = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
}

module.exports = { criarToken, verificarToken, clienteDe, hashSenha, senhaConfere, senhaCorreta, tokenDoPedido, configurado: () => !!segredo() };
