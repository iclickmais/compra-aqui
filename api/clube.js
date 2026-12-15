// Cartão de cashback do cliente, guardado no servidor por número de telefone.
// GET /api/clube?tenant=compraaqui&tel=923000111 -> { clube }
//
// O cartão é criado/creditado quando a loja confirma o pagamento de um
// pedido (ver api/pedidos.js). O saldo é em Kwanza, só serve nesta loja e não
// é levantável; é usado como desconto no checkout.
const { lerJSON } = require('./_lib/blobstore');
const { responder, metodoPermitido, tenantDe } = require('./_lib/http');
const { limitar } = require('./_lib/limite');

const telLimpo = t => String(t || '').replace(/\D/g, '').slice(-9);
const chaveClube = (tenant, tel) => `tenants/${tenant}/clube/${telLimpo(tel)}`;
const vista = c => (c ? { tel: c.tel, nome: c.nome, carteira: Math.max(0, Math.round(+c.carteira || 0)), historico: c.historico || [], desafio: c.desafio || null } : null);

module.exports = async (req, res) => {
  if (!metodoPermitido(req, res, 'GET')) return;
  if (!limitar(req, res, { rota: 'clube', max: 60, minutos: 10 })) return;
  const tenant = tenantDe(req, {});
  if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
  const tel = telLimpo(req.query && req.query.tel);
  if (!/^9\d{8}$/.test(tel)) return responder(res, 400, { error: 'Número inválido' });
  return responder(res, 200, { clube: vista(await lerJSON(chaveClube(tenant, tel))) });
};
