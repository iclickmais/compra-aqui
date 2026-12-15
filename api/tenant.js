// Loja: configuração, backup, registo de lojas e subscrição/marketing.
//
// GET  /api/tenant?id=compraaqui                  -> { tenant }
// GET  /api/tenant?id=compraaqui&backup=1         -> exportação JSON (admin da loja)
// GET  /api/tenant?id=compraaqui&subscricao=1     -> { subscricao } (admin da loja)
// GET  /api/tenant?todas=1                    -> { lojas: [{ id, dados, subscricao }] } (master)
// PUT  /api/tenant { tenant, dados }          -> guarda configuração (admin da loja)
// POST /api/tenant { acao:'criar-loja', id, dados, dono }             (master)
// POST /api/tenant { acao:'pedir-pagamento', tenant, plano, diasExtra } (admin da loja)
// POST /api/tenant { acao:'confirmar-pagamento', tenant, pagamentoId, estado } (master)
const { lerJSON, lerColecao, listar, escreverJSON } = require('./_lib/blobstore');
const { lerCorpo, responder, metodoPermitido, tenantDe, exigirAdmin, exigirPapel, exigirTenant } = require('./_lib/http');
const { hashSenha, clienteDe } = require('./_lib/auth');
const atividade = require('./_lib/atividade');

const texto = (v, n) => String(v === null || v === undefined ? '' : v).slice(0, n);
const CAMPOS = ['marca', 'sub', 'nome', 'whatsapp', 'endereco', 'cidade', 'logo', 'capa'];const PLANO = { valor: 15000, dias: 90, patrocinio: 4 };
const DIA_EXTRA = 2000;
const WHATSAPP_AGENTE = { valor: 25000, dias: 30, promo: 0.5 };
const promoWhatsapp = () => process.env.WHATSAPP_PROMO ? process.env.WHATSAPP_PROMO === '1' : new Date().getMonth() === 11;
const valorWhatsapp = () => promoWhatsapp() ? Math.round(WHATSAPP_AGENTE.valor * (1 - WHATSAPP_AGENTE.promo)) : WHATSAPP_AGENTE.valor;
const chaveSub = t => `tenants/${t}/subscricao`;
const novoConvite = () => 'KZ-' + Math.floor(1000 + Math.random() * 9000);
const idValido = id => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);

function limparTenant(d) {
  if (!d || typeof d !== 'object') return null;
  const t = {};
  CAMPOS.forEach(k => { if (d[k] != null) t[k] = texto(d[k], k === 'logo' ? 300000 : k === 'capa' ? 500000 : 120); });
  if (t.whatsapp) t.whatsapp = t.whatsapp.replace(/\D/g, '').slice(0, 15);
  ['logo', 'capa'].forEach(k => { if (t[k] && !/^(data:image\/|https?:\/\/|\/uploads\/)/.test(t[k])) delete t[k]; });
  if (d.cor && typeof d.cor === 'object' && Number.isFinite(+d.cor.h) && Number.isFinite(+d.cor.s)) {
    t.cor = { h: Math.round(+d.cor.h) % 360, s: Math.max(0, Math.min(1, +d.cor.s)) };
  }
  if (d.fidelidade && typeof d.fidelidade === 'object') {
    const pct = [5, 10, 20, 25].includes(+d.fidelidade.cashback) ? +d.fidelidade.cashback : 10;
    t.fidelidade = { cashback: pct, desafio: d.fidelidade.desafio !== false };
  }
  return t;
}

const subVazia = () => ({ plano: null, inicio: 0, fim: 0, patrocinioDias: 0, agenteFim: 0, pagamentos: [] });
function subPublica(s) {
  s = s || subVazia();
  return {
    plano: s.plano || null,
    ativa: !!s.fim && s.fim > Date.now(),
    fim: s.fim || 0,
    patrocinioDias: Math.max(0, s.patrocinioDias || 0),
    agenteAtivo: !!s.agenteFim && s.agenteFim > Date.now(),
    agenteFim: s.agenteFim || 0,
    pagamentos: (s.pagamentos || []).slice(-20),
  };
}

module.exports = async (req, res) => {
  if (!metodoPermitido(req, res, 'GET', 'POST', 'PUT')) return;
  const corpo = ['POST', 'PUT'].includes(req.method) ? await lerCorpo(req) : {};
  const query = req.query || {};
  const tenant = tenantDe(req, corpo);

  if (req.method === 'GET') {
    // Registo de lojas (só o master da plataforma).
    if (query.todas && !query.atividade) {
      if (!exigirPapel(req, res, ['master'])) return;
      const nomes = await listar('tenants');
      const ids = [...new Set(nomes.filter(n => /\/tenant$/.test(n)).map(n => n.split('/')[1]).filter(idValido))];
      const lojas = [];
      let receitaTotal = 0, receitaMes = 0, pendentes = 0, ativas = 0;
      const agora = new Date();
      for (const id of ids) {
        const sub = subPublica(await lerJSON(chaveSub(id)));
        if (sub.ativa) ativas++;
        for (const p of sub.pagamentos) {
          if (p.estado === 'pago') {
            receitaTotal += p.valor || 0;
            const d = new Date(p.data || 0);
            if (d.getFullYear() === agora.getFullYear() && d.getMonth() === agora.getMonth()) receitaMes += p.valor || 0;
          } else if (p.estado === 'pendente') pendentes++;
        }
        lojas.push({ id, dados: await lerJSON(`tenants/${id}/tenant`), subscricao: sub });
      }
      return responder(res, 200, { lojas, resumo: { lojas: lojas.length, ativas, receitaTotal, receitaMes, pendentes } });
    }

    if (query.atividade) {
      if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
      if (!exigirAdmin(req, res)) return;
      if (!exigirTenant(req, res, tenant)) return;
      if (query.todas && clienteDe(req).papel === 'master') {
        const nomes = await listar('tenants');
        const ids = [...new Set(nomes.filter(n => /\/tenant$/.test(n)).map(n => n.split('/')[1]).filter(idValido))];
        const tudo = [];
        for (const id of ids) tudo.push(...(await atividade.listar(id, 15)));
        tudo.sort((a, b) => (b.d || 0) - (a.d || 0));
        return responder(res, 200, { atividade: tudo.slice(0, 50) });
      }
      return responder(res, 200, { atividade: await atividade.listar(tenant, 30) });
    }

    if (query.subscricao) {
      if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
      if (!exigirAdmin(req, res)) return;
      if (!exigirTenant(req, res, tenant)) return;
      return responder(res, 200, { subscricao: subPublica(await lerJSON(chaveSub(tenant))) });
    }

    if (query.clientes) {
      if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
      if (!exigirAdmin(req, res)) return;
      if (!exigirTenant(req, res, tenant)) return;
      const lista = await lerColecao(`tenants/${tenant}/pedidos`, 1000);
      const mapa = {};
      lista.filter(p => p.pago).forEach(p => {
        const tel = String(p.tel || '').replace(/\D/g, '').slice(-9);
        if (!tel) return;
        const c = mapa[tel] || (mapa[tel] = { tel, nome: '', pedidos: 0, total: 0, ultimo: 0 });
        c.pedidos += 1;
        c.total += p.total || 0;
        c.ultimo = Math.max(c.ultimo, p.data || 0);
        if (p.nome) c.nome = p.nome;
      });
      const clientes = Object.values(mapa).sort((a, b) => b.total - a.total).slice(0, 20);
      return responder(res, 200, { clientes });
    }

    if (query.backup) {
      if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
      if (!exigirAdmin(req, res)) return;
      if (!exigirTenant(req, res, tenant)) return;
      const equipa = (await lerJSON(`tenants/${tenant}/equipa`)) || [];
      const pedidos = await lerColecao(`tenants/${tenant}/pedidos`, 500);
      const cartoes = await lerColecao(`tenants/${tenant}/clube`, 500);
      res.setHeader('Content-Disposition', `attachment; filename="compraaqui-${tenant}-${new Date().toISOString().slice(0, 10)}.json"`);
      return responder(res, 200, {
        geradoEm: new Date().toISOString(),
        tenant,
        dados: await lerJSON(`tenants/${tenant}/tenant`),
        menu: await lerJSON(`tenants/${tenant}/menu`),
        equipa: equipa.map(e => ({ nome: e.nome, email: e.email, papel: e.papel, convite: e.convite })),
        pedidos: pedidos.sort((a, b) => (b.data || 0) - (a.data || 0)),
        clube: cartoes.map(c => ({ tel: c.tel, nome: c.nome, pontos: c.pontos, selos: c.selos, historico: c.historico || [] })),
        subscricao: subPublica(await lerJSON(chaveSub(tenant))),
      });
    }

    if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
    return responder(res, 200, { tenant: await lerJSON(`tenants/${tenant}/tenant`) });
  }

  if (req.method === 'PUT') {
    if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
    if (!exigirAdmin(req, res)) return;
    if (!exigirTenant(req, res, tenant)) return;
    const dados = limparTenant(corpo.dados);
    if (!dados) return responder(res, 400, { error: 'Dados inválidos' });
    await escreverJSON(`tenants/${tenant}/tenant`, dados);
    return responder(res, 200, { ok: true });
  }

  // ---------- ações POST ----------
  const acao = String(corpo.acao || '');

  if (acao === 'criar-loja') {
    if (!exigirPapel(req, res, ['master'])) return;
    const id = String(corpo.id || '').trim().toLowerCase();
    if (!idValido(id)) return responder(res, 400, { error: 'Identificador inválido (a-z, 0-9 e -)' });
    if (await lerJSON(`tenants/${id}/tenant`)) return responder(res, 409, { error: 'Já existe uma loja com esse identificador' });
    const dados = limparTenant(corpo.dados) || {};
    await escreverJSON(`tenants/${id}/tenant`, dados);
    if (!(await lerJSON(`tenants/${id}/menu`))) await escreverJSON(`tenants/${id}/menu`, []);

    const dono = corpo.dono || {};
    const email = texto(dono.email, 120).trim().toLowerCase();
    let convite = null;
    if (email) {
      const senha = String(dono.senha || '');
      if (senha.length < 6) return responder(res, 400, { error: 'A senha do dono precisa de 6 caracteres' });
      convite = novoConvite();
      const { salt, hash } = hashSenha(senha);
      await escreverJSON(`tenants/${id}/equipa`, [{
        nome: texto(dono.nome, 60).trim() || email,
        email,
        papel: 'admin',
        convite,
        senhaSalt: salt,
        senhaHash: hash,
      }]);
    }
    return responder(res, 201, { loja: { id, dados, convite } });
  }

  if (acao === 'pedir-pagamento') {
    if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
    if (!exigirAdmin(req, res)) return;
    if (!exigirTenant(req, res, tenant)) return;
    const plano = corpo.plano === 'trimestral' ? 'trimestral' : corpo.plano === 'whatsapp' ? 'whatsapp' : 'extra';
    const diasExtra = Math.max(0, Math.min(90, Math.round(+corpo.diasExtra || 0)));
    const valor = plano === 'trimestral' ? PLANO.valor : plano === 'whatsapp' ? valorWhatsapp() : diasExtra * DIA_EXTRA;
    if (!valor) return responder(res, 400, { error: 'Escolhe um plano ou dias de patrocínio' });
    const s = (await lerJSON(chaveSub(tenant))) || subVazia();
    const pagamento = { id: Date.now().toString(36), data: Date.now(), plano, diasExtra, valor, estado: 'pendente' };
    s.pagamentos = [...(s.pagamentos || []), pagamento].slice(-50);
    await escreverJSON(chaveSub(tenant), s);
    return responder(res, 201, { pagamento, subscricao: subPublica(s) });
  }

  if (acao === 'confirmar-pagamento') {
    if (!exigirPapel(req, res, ['master'])) return;
    if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
    const s = (await lerJSON(chaveSub(tenant))) || subVazia();
    const pag = (s.pagamentos || []).find(p => p.id === String(corpo.pagamentoId || ''));
    if (!pag) return responder(res, 404, { error: 'Pagamento não encontrado' });
    if (pag.estado !== 'pendente') return responder(res, 409, { error: 'Pagamento já tratado' });
    pag.confirmadoEm = Date.now();
    if (corpo.estado === 'recusado') {
      pag.estado = 'recusado';
    } else {
      pag.estado = 'pago';
      const agora = Date.now();
      if (pag.plano === 'whatsapp') {
        s.agenteFim = Math.max(agora, s.agenteFim || 0) + WHATSAPP_AGENTE.dias * 86400000;
      } else if (pag.plano === 'trimestral') {
        s.plano = 'trimestral';
        s.inicio = s.inicio || agora;
        s.fim = Math.max(agora, s.fim || 0) + PLANO.dias * 86400000;
        s.patrocinioDias = (s.patrocinioDias || 0) + PLANO.patrocinio;
      }
      s.patrocinioDias = (s.patrocinioDias || 0) + (pag.diasExtra || 0);
    }
    await escreverJSON(chaveSub(tenant), s);
    await atividade.registar(tenant, 'plano',
      (pag.estado === 'recusado' ? 'Pagamento recusado' : 'Pagamento confirmado') + ' · ' +
      (pag.plano === 'whatsapp' ? 'Agente WhatsApp' : pag.plano === 'trimestral' ? 'Plano trimestral' : (pag.diasExtra || 0) + ' dias') + ' · ' + (pag.valor || 0) + ' Kz');
    return responder(res, 200, { subscricao: subPublica(s) });
  }

  if (acao === 'ativar-plano') {
    if (!exigirPapel(req, res, ['master'])) return;
    if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
    const s = (await lerJSON(chaveSub(tenant))) || subVazia();
    const tipo = corpo.tipo === 'whatsapp' ? 'whatsapp' : 'trimestral';
    const agora = Date.now();
    const pagamento = {
      id: Date.now().toString(36),
      data: agora,
      plano: tipo,
      diasExtra: 0,
      valor: tipo === 'whatsapp' ? valorWhatsapp() : PLANO.valor,
      estado: 'pago',
      confirmadoEm: agora,
      manual: true,
    };
    s.pagamentos = [...(s.pagamentos || []), pagamento].slice(-50);
    if (tipo === 'whatsapp') {
      s.agenteFim = Math.max(agora, s.agenteFim || 0) + WHATSAPP_AGENTE.dias * 86400000;
    } else {
      s.plano = 'trimestral';
      s.inicio = s.inicio || agora;
      s.fim = Math.max(agora, s.fim || 0) + PLANO.dias * 86400000;
      s.patrocinioDias = (s.patrocinioDias || 0) + PLANO.patrocinio;
    }
    await escreverJSON(chaveSub(tenant), s);
    await atividade.registar(tenant, 'plano', (tipo === 'whatsapp' ? 'Agente WhatsApp ativado' : 'Plano trimestral ativado') + ' · ' + (pagamento.valor || 0) + ' Kz');
    return responder(res, 200, { subscricao: subPublica(s) });
  }

  return responder(res, 400, { error: 'Ação inválida' });
};
