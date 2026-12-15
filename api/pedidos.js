// POST   /api/pedidos { tenant, pedido }            (cliente)
// GET    /api/pedidos?tenant=compraaqui                   (admin)
// PATCH  /api/pedidos { tenant, num, estadoAdmin }    (admin)
// DELETE /api/pedidos?tenant=compraaqui&num=KZ-...        (admin)
const { lerColecao, lerJSON, escreverJSON, apagar } = require('./_lib/blobstore');
const { lerCorpo, responder, metodoPermitido, tenantDe, exigirAdmin, exigirTenant } = require('./_lib/http');
const { limitar } = require('./_lib/limite');
const atividade = require('./_lib/atividade');

const texto = (v, n) => String(v == null ? '' : v).slice(0, n);
const numero = v => Math.max(0, Math.round(+v || 0));
const telClube = t => String(t || '').replace(/\D/g, '').slice(-9);

// Credita (ou reverte) a carteira de cashback quando a loja confirma o pagamento.
// Tudo em Kwanza: percentagem do total numa carteira que só serve nesta loja.
// É idempotente: um pedido nunca entra duas vezes no histórico.
async function atualizarClube(tenant, pedido, creditar) {
  const tel = telClube(pedido.tel);
  if (!/^9\d{8}$/.test(tel)) return null;
  const chave = `tenants/${tenant}/clube/${tel}`;
  const c = (await lerJSON(chave)) || { tel, nome: pedido.nome || 'Cliente', carteira: 0, historico: [] };
  c.historico = Array.isArray(c.historico) ? c.historico : [];
  c.carteira = Math.max(0, Math.round(+c.carteira || 0));
  delete c.pontos;
  delete c.selos;
  const ix = c.historico.findIndex(h => h && h.pedido === pedido.num);

  const cfg = (await lerJSON(`tenants/${tenant}/tenant`)) || {};
  const fid = cfg.fidelidade || {};
  const pct = [5, 10, 20, 25].includes(+fid.cashback) ? +fid.cashback : 10;

  if (creditar) {
    if (ix === -1) {
      const ganho = Math.floor((pedido.total || 0) * pct / 100);
      const usado = Math.max(0, Math.min(Math.round(+pedido.cashbackUsado || 0), c.carteira));
      c.carteira = Math.max(0, c.carteira - usado + ganho);
      c.historico.unshift({ d: Date.now(), txt: `Cashback ${pct}% · Pedido ${pedido.num}`, pts: ganho - usado, pedido: pedido.num, cashback: true });
    }
  } else if (ix >= 0) {
    const h = c.historico[ix];
    if (h.cashback) c.carteira = Math.max(0, c.carteira - (h.pts || 0));
    c.historico.splice(ix, 1);
  }
  if (pedido.nome) c.nome = pedido.nome;

  /* Desafio: 10 pedidos em 15 dias -> 1 prémio grátis. */
  const desafioAtivo = fid.desafio !== false;
  if (desafioAtivo && creditar && ix === -1) {
    const agora = Date.now();
    const d = (c.desafio && typeof c.desafio === 'object') ? c.desafio : { inicio: 0, contagem: 0, premios: 0 };
    if (!d.inicio || agora - d.inicio > 15 * 86400000) { d.inicio = agora; d.contagem = 0; }
    d.contagem = (+d.contagem || 0) + 1;
    if (d.contagem >= 10) {
      d.premios = (+d.premios || 0) + 1;
      d.contagem = 0;
      d.inicio = 0;
      c.historico.unshift({ d: agora, txt: 'Desafio 10 em 15 dias · prémio grátis', pts: 0, premio: true });
    }
    c.desafio = d;
  } else if (desafioAtivo && !creditar && c.desafio && c.desafio.contagem > 0) {
    c.desafio.contagem -= 1;
  }

  c.historico = c.historico.slice(0, 100);
  await escreverJSON(chave, c);
  return c;
}

// Desconta o stock ao encomendar e repõe ao apagar. Best-effort: o Blob não é
// transacional, por isso dois pedidos simultâneos do último item podem esgotar
// antes do tempo (nunca fica stock negativo).
async function ajustarStock(tenant, pedido, repor) {
  const chave = `tenants/${tenant}/menu`;
  const menu = await lerJSON(chave);
  if (!Array.isArray(menu)) return;
  let mudou = false;
  (pedido.itens || []).forEach(it => {
    if (!it.id) return;
    const m = menu.find(x => x && x.id === it.id);
    if (m && typeof m.stock === 'number') {
      m.stock = Math.max(0, m.stock + (repor ? it.qtd : -it.qtd));
      mudou = true;
    }
  });
  if (mudou) await escreverJSON(chave, menu);
}

function limparPedido(p) {
  if (!p || typeof p !== 'object') return null;
  const num = texto(p.num, 24).toUpperCase();
  if (!/^KZ-[A-Z0-9-]{4,24}$/.test(num)) return null;
  const itens = Array.isArray(p.itens) ? p.itens.slice(0, 60).map(i => ({
    id: texto(i && i.id, 40),
    nome: texto(i && i.nome, 120),
    qtd: Math.max(1, Math.min(99, Math.round(+((i && i.qtd) || 1)))),
    total: numero(i && i.total),
    detalhes: texto(i && i.detalhes, 200),
  })) : [];
  const total = numero(p.total);
  return {
    num,
    data: numero(p.data) || Date.now(),
    modo: p.modo === 'recolha' ? 'recolha' : 'entrega',
    pagamento: texto(p.pagamento, 40),
    destino: p.destino === 'whatsapp' ? 'whatsapp' : 'app',
    nome: texto(p.nome, 80),
    tel: texto(p.tel, 30),
    morada: texto(p.morada, 240),
    notas: texto(p.notas, 240),
    itens,
    subtotal: numero(p.subtotal),
    desconto: numero(p.desconto),
    entrega: numero(p.entrega),
    total,
    cashbackUsado: numero(p.cashbackUsado),
    estadoAdmin: p.estadoAdmin == null ? null : Math.max(0, Math.min(3, Math.round(+p.estadoAdmin || 0))),
    /* O cliente nunca marca o pagamento como confirmado: só a loja o pode fazer. */
    pago: false,
    pagoEm: null,
  };
}

module.exports = async (req, res) => {
  const corpo = ['POST', 'PATCH'].includes(req.method) ? await lerCorpo(req) : {};
  const tenant = tenantDe(req, corpo);
  if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
  if (!metodoPermitido(req, res, 'GET', 'POST', 'PATCH', 'DELETE')) return;

  if (req.method === 'POST') {
    if (!limitar(req, res, { rota: 'pedidos', max: 20, minutos: 10 })) return;
    const pedido = limparPedido(corpo.pedido);
    if (!pedido) return responder(res, 400, { error: 'Pedido inválido' });
    const chave = `tenants/${tenant}/pedidos/${pedido.num}`;
    if (await lerJSON(chave)) return responder(res, 409, { error: 'Número de pedido repetido' });
    await escreverJSON(chave, pedido);
    await atividade.registar(tenant, 'pedido', 'Novo pedido ' + pedido.num + ' · ' + (pedido.nome || 'Cliente') + ' · ' + pedido.total + ' Kz', { num: pedido.num });
    try { await ajustarStock(tenant, pedido, false); } catch (e) {}
    try {
      const { enviarPush } = require('./_lib/push');
      await enviarPush(tenant, { titulo: 'Novo pedido · ' + pedido.num, corpo: (pedido.nome || 'Cliente') + ' · ' + pedido.total + ' Kz', url: '/' });
    } catch (e) { /* o pedido não depende do push */ }
    return responder(res, 201, { pedido });
  }

  if (!exigirAdmin(req, res)) return;
  if (!exigirTenant(req, res, tenant)) return;

  if (req.method === 'GET') {
    const lista = await lerColecao(`tenants/${tenant}/pedidos`, 200);
    lista.sort((a, b) => (b.data || 0) - (a.data || 0));
    return responder(res, 200, { pedidos: lista.slice(0, 60) });
  }

  const num = texto(corpo.num || (req.query && req.query.num), 24).toUpperCase();
  if (!/^KZ-[A-Z0-9-]{4,24}$/.test(num)) return responder(res, 400, { error: 'Número inválido' });
  const chave = `tenants/${tenant}/pedidos/${num}`;

  if (req.method === 'PATCH') {
    const pedido = await lerJSON(chave);
    if (!pedido) return responder(res, 404, { error: 'Pedido não encontrado' });
    const eraPago = pedido.pago === true;
    if (corpo.estadoAdmin != null) pedido.estadoAdmin = Math.max(0, Math.min(3, Math.round(+corpo.estadoAdmin || 0)));
    if (typeof corpo.pago === 'boolean') {
      pedido.pago = corpo.pago;
      pedido.pagoEm = corpo.pago ? Date.now() : null;
    }
    await escreverJSON(chave, pedido);
    let clube = null;
    if (typeof corpo.pago === 'boolean' && corpo.pago !== eraPago) {
      try { clube = await atualizarClube(tenant, pedido, corpo.pago); } catch (e) { /* o pedido fica guardado mesmo que o clube falhe */ }
      await atividade.registar(tenant, 'pagamento',
        (corpo.pago ? 'Pagamento confirmado' : 'Pagamento revertido') + ' · ' + pedido.num + ' · ' + (pedido.total || 0) + ' Kz',
        { num: pedido.num });
    }
    if (corpo.estadoAdmin != null) {
      await atividade.registar(tenant, 'estado', 'Pedido ' + pedido.num + ' → estado ' + ((pedido.estadoAdmin || 0) + 1) + '/4', { num: pedido.num });
    }
    return responder(res, 200, { pedido, clube });
  }

  // DELETE
  const pedidoApagado = await lerJSON(chave);
  await apagar(chave);
  if (pedidoApagado) {
    try { await ajustarStock(tenant, pedidoApagado, true); } catch (e) {}
    if (pedidoApagado.pago) { try { await atualizarClube(tenant, pedidoApagado, false); } catch (e) {} }
  }
  return responder(res, 200, { ok: true });
};
