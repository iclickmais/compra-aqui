/* Sincronização com o servidor (Vercel Blob via /api).
   O painel liga-se com a chave de administração; o menu, a equipa,
   os dados da loja e os pedidos passam a ser partilhados entre dispositivos.
   Sem servidor (file:// ou API em falta) tudo continua a funcionar em local. */
(function(){
  const API = '/api';
  const TEN = (typeof TENANTE !== 'undefined' && TENANTE.id) ? TENANTE.id : 'compraaqui';
  const loja = {
    get: k => { try { return localStorage.getItem(TEN + '_' + k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(TEN + '_' + k, v); } catch (e) {} },
    del: k => { try { localStorage.removeItem(TEN + '_' + k); } catch (e) {} },
  };
  const online = location.protocol !== 'file:';
  const inicioSync = Date.now();
  const token = () => loja.get('api_token') || '';
  const ligado = () => online && !!token();

  async function chamar(metodo, caminho, corpo) {
    const h = { 'Content-Type': 'application/json' };
    const t = token();
    if (t) h.Authorization = 'Bearer ' + t;
    const r = await fetch(API + caminho, { method: metodo, headers: h, body: corpo ? JSON.stringify(corpo) : undefined });
    let j = null;
    try { j = await r.json(); } catch (e) {}
    if (!r.ok) throw new Error((j && j.error) || ('HTTP ' + r.status));
    return j;
  }

  function toastar(msg) {
    if (typeof toast === 'function') toast(msg);
  }

  function aplicarMenuRemoto(menuRemoto) {
    if (!Array.isArray(menuRemoto)) return;
    loja.set('menu', JSON.stringify(menuRemoto));
    if (typeof menu !== 'undefined') menu = menuRemoto;
    if (typeof renderMenu === 'function') renderMenu();
  }
  function aplicarPedidosRemotos(lista) {
    if (typeof pedidos === 'undefined' || !Array.isArray(lista)) return;
    /* Junta com os pedidos locais em vez de os apagar (não perde pedidos feitos offline). */
    const mapa = new Map(pedidos.map(p => [p.num, p]));
    lista.forEach(p => mapa.set(p.num, p));
    pedidos = [...mapa.values()].sort((a, b) => (b.data || 0) - (a.data || 0));
    if (typeof guardar === 'function') guardar();
    if (typeof renderPedidos === 'function') renderPedidos();
    if (typeof sessao !== 'undefined' && sessao && typeof abaAdmin !== 'undefined' && abaAdmin === 'pedidos' &&
        document.getElementById('ecraAdmin') && document.getElementById('ecraAdmin').classList.contains('ativo') &&
        typeof renderAdmin === 'function') renderAdmin();
  }

  const notificacoes = {
    suportado: () => typeof Notification !== 'undefined',
    permissao: () => (typeof Notification !== 'undefined' ? Notification.permission : 'indisponivel'),
    async pedir() {
      if (typeof Notification === 'undefined') return toastar('Este browser não suporta notificações');
      const r = await Notification.requestPermission();
      toastar(r === 'granted' ? 'Notificações de pedidos ativas' : 'Notificações recusadas');
      if (typeof renderAdmin === 'function') renderAdmin();
    },
    mostrar(titulo, corpo) {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      try {
        const n = new Notification(titulo, { body: corpo, icon: '/icon-192.png', tag: 'compraaqui-pedido' });
        n.onclick = () => { window.focus(); n.close(); };
      } catch (e) {}
    },
  };

  let numerosVistos = null;
  async function vigiarPedidos() {
    if (!ligado() || document.hidden) return;
    if (typeof sessao === 'undefined' || !sessao) return;
    try {
      const j = await chamar('GET', '/pedidos?tenant=' + encodeURIComponent(TEN));
      const lista = j.pedidos || [];
      if (numerosVistos) {
        const novos = lista.filter(p => !numerosVistos.has(p.num));
        if (novos.length) {
          const p = novos[0];
          const total = Number(p.total || 0).toLocaleString('pt-AO') + ' Kz';
          notificacoes.mostrar('Novo pedido · ' + (typeof TENANTE !== 'undefined' ? TENANTE.marca : TEN), p.num + ' · ' + (p.nome || '') + ' · ' + total);
          toastar('Novo pedido: ' + p.num);
        }
      }
      numerosVistos = new Set(lista.map(p => p.num));
      aplicarPedidosRemotos(lista);
      await SYNC.carregarAtividade(true);
    } catch (e) {}
  }
  setInterval(vigiarPedidos, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) vigiarPedidos(); });

  function base64UrlParaBytes(s) {
    const pad = '='.repeat((4 - (s.length % 4)) % 4);
    const b = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(b, c => c.charCodeAt(0));
  }

  let timerMenu = null;
  const SYNC = {
    ligado,
    tenant: TEN,

    async ligar(chave) {
      const r = await chamar('POST', '/login', { senha: chave, tenant: TEN });
      loja.set('api_token', r.token);
      await SYNC.puxarTudo();
      toastar('Servidor ligado');
    },
    async entrarConta(email, senha) {
      const j = await chamar('POST', '/login', { email, senha, tenant: TEN });
      loja.set('api_token', j.token);
      await SYNC.puxarTudo();
      return { email: String(email || '').toLowerCase(), nome: j.nome || email, papel: j.papel || 'admin', deveMudarSenha: !!j.deveMudarSenha };
    },
    async mudarSenha(senhaAtual, novaSenha) {
      return chamar('POST', '/equipa', { acao: 'mudar-senha', tenant: TEN, senhaAtual, novaSenha });
    },
    async criarMasterConta(nome, email, senha) {
      const j = await chamar('POST', '/equipa', { acao: 'criar-master', tenant: TEN, nome, email, senha });
      loja.set('api_token', j.token);
      if (Array.isArray(j.equipa)) {
        loja.set('equipa', JSON.stringify(j.equipa));
        if (typeof equipa !== 'undefined') equipa = j.equipa;
      }
      await SYNC.puxarTudo();
      return { email: String(email || '').toLowerCase(), nome: j.nome || nome, papel: 'master' };
    },
    desligar() {
      loja.del('api_token');
      toastar('Servidor desligado');
      if (typeof renderAdmin === 'function') renderAdmin();
    },

    async puxarTudo() {
      if (!ligado()) return;
      try {
        const [m, eq, t] = await Promise.all([
          chamar('GET', '/menu?tenant=' + encodeURIComponent(TEN)),
          chamar('GET', '/equipa?tenant=' + encodeURIComponent(TEN)),
          chamar('GET', '/tenant?tenant=' + encodeURIComponent(TEN)),
        ]);
        if (m.menu) aplicarMenuRemoto(m.menu);
        if (Array.isArray(eq.equipa) && eq.equipa.length) {
          loja.set('equipa', JSON.stringify(eq.equipa));
          if (typeof equipa !== 'undefined') equipa = eq.equipa;
        }
        if (t.tenant) {
          loja.set('cfg', JSON.stringify(t.tenant));
          if (typeof TENANTE !== 'undefined') Object.assign(TENANTE, t.tenant);
          if (typeof aplicarMarca === 'function') aplicarMarca();
        }
        const p = await chamar('GET', '/pedidos?tenant=' + encodeURIComponent(TEN));
        aplicarPedidosRemotos(p.pedidos);
        await SYNC.clubePuxar();
        if (typeof renderAdmin === 'function') renderAdmin();
      } catch (e) {
        if (/401/.test(e.message)) { loja.del('api_token'); toastar('Sessão do servidor expirou'); }
        else toastar('Servidor: ' + e.message);
      }
    },

    menuGuardado(menuAtual) {
      if (!ligado()) return;
      clearTimeout(timerMenu);
      timerMenu = setTimeout(async () => {
        try { await chamar('PUT', '/menu', { tenant: TEN, menu: menuAtual }); }
        catch (e) { toastar('Menu não sincronizou: ' + e.message); }
      }, 800);
    },

    pedidoCriado(p) {
      if (!ligado()) return;
      chamar('POST', '/pedidos', { tenant: TEN, pedido: p }).catch(() => {});
    },
    pedidoAtualizado(p) {
      if (!ligado()) return;
      (async () => {
        try {
          await chamar('PATCH', '/pedidos', { tenant: TEN, num: p.num, estadoAdmin: p.estadoAdmin, pago: !!p.pago });
          await SYNC.clubePuxar();   // o servidor creditou o clube ao confirmar o pagamento
        } catch (e) {}
      })();
    },
    pedidoApagado(num) {
      if (!ligado()) return;
      chamar('DELETE', '/pedidos?tenant=' + encodeURIComponent(TEN) + '&num=' + encodeURIComponent(num)).catch(() => {});
    },

    equipaGuardada(lista) {
      if (!ligado()) return;
      chamar('PUT', '/equipa', { tenant: TEN, equipa: lista }).catch(() => {});
    },
    tenantGuardado(dados) {
      if (!ligado()) return;
      chamar('PUT', '/tenant', { tenant: TEN, dados }).catch(() => {});
    },

    async carregarLojas() {
      const j = await chamar('GET', '/tenant?todas=1');
      return { lojas: j.lojas || [], resumo: j.resumo || null };
    },
    async criarLoja(dados) {
      return chamar('POST', '/tenant', { acao: 'criar-loja', ...dados });
    },
    async carregarSubscricao() {
      const j = await chamar('GET', '/tenant?tenant=' + encodeURIComponent(TEN) + '&subscricao=1');
      return j.subscricao;
    },
    async carregarClientes() {
      const j = await chamar('GET', '/tenant?tenant=' + encodeURIComponent(TEN) + '&clientes=1');
      return j.clientes || [];
    },
    async pedirPagamento(pedido) {
      return chamar('POST', '/tenant', { acao: 'pedir-pagamento', tenant: TEN, ...pedido });
    },
    async confirmarPagamento(tenant, pagamentoId, estado) {
      return chamar('POST', '/tenant', { acao: 'confirmar-pagamento', tenant, pagamentoId, estado });
    },
    async carregarAtividade(avisar) {
      if (!ligado()) return [];
      try {
        const j = await chamar('GET', '/tenant?tenant=' + encodeURIComponent(TEN) + '&atividade=1' + ((typeof sessao !== 'undefined' && sessao && sessao.papel === 'master') ? '&todas=1' : ''));
        const lista = j.atividade || [];
        const vistas = +loja.get('atividade_vista') || 0;
        if (typeof atividade !== 'undefined') atividade = lista;
        if (avisar && lista.length) {
          const novas = lista.filter(e => (e.d || 0) > Math.max(vistas, inicioSync));
          if (novas.length) notificacoes.mostrar('Novo em ' + (typeof TENANTE !== 'undefined' ? TENANTE.marca : 'COMPRA AQUI'), novas[0].txt || 'Atividade nova');
        }
        const badge = document.getElementById('badgeAtividade');
        if (badge) {
          const n = lista.filter(e => (e.d || 0) > vistas).length;
          badge.textContent = n;
          badge.hidden = n === 0;
        }
        const caixa = document.getElementById('atividadeLista');
        if (caixa) {
          caixa.innerHTML = lista.length
            ? lista.map(e => `<div class="linha-top"><span>${esc(e.txt)}</span><small style="color:var(--suave);white-space:nowrap">${new Date(e.d).toLocaleString('pt-AO',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</small></div>`).join('')
            : '<p class="dica">Sem atividade.</p>';
        }
        return lista;
      } catch (e) { return []; }
    },
    async ativarPlano(tenant, tipo) {
      return chamar('POST', '/tenant', { acao: 'ativar-plano', tenant, tipo });
    },

    async descarregarBackup() {
      const t = token();
      if (!t) throw new Error('Liga primeiro o servidor');
      const r = await fetch(API + '/tenant?tenant=' + encodeURIComponent(TEN) + '&backup=1', { headers: { Authorization: 'Bearer ' + t } });
      if (!r.ok) {
        let j = {};
        try { j = await r.json(); } catch (e) {}
        throw new Error(j.error || ('HTTP ' + r.status));
      }
      const texto = await r.text();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([texto], { type: 'application/json' }));
      a.download = 'compraaqui-' + TEN + '-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },

    async clubePuxar() {
      if (!ligado() || typeof clube === 'undefined') return;
      const tel = clube.tel || (typeof identidade !== 'undefined' ? String(identidade.tel || '').replace(/\D/g, '').slice(-9) : '');
      if (!/^9\d{8}$/.test(tel)) return;
      try {
        const j = await chamar('GET', '/clube?tenant=' + encodeURIComponent(TEN) + '&tel=' + tel);
        if (!j.clube) return;
        Object.assign(clube, {
          carteira: Math.max(0, Math.round(+j.clube.carteira || 0)),
          historico: j.clube.historico || [],
          nome: j.clube.nome || clube.nome,
          numero: 'KZ ' + tel,
          desafio: j.clube.desafio || null,
        });
        if (typeof guardarClube === 'function') guardarClube();
        const ecra = document.getElementById('ecraClube');
        if (ecra && ecra.classList.contains('ativo') && typeof renderClube === 'function') renderClube();
      } catch (e) {}
    },

    permissaoNotificacoes() { return notificacoes.permissao(); },
    async ativarPush() {
      if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        return notificacoes.pedir();
      }
      const permissao = await Notification.requestPermission();
      if (permissao !== 'granted') throw new Error('Permissão de notificações recusada');
      const reg = await navigator.serviceWorker.ready;
      const j = await chamar('GET', '/push?tenant=' + encodeURIComponent(TEN));
      if (!j.chavePublica) throw new Error('Push não configurado no servidor');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlParaBytes(j.chavePublica) });
      await chamar('POST', '/push', { tenant: TEN, subscription: sub.toJSON() });
      toastar('Notificações ativas neste dispositivo');
    },
    async enviarFoto(dataUrl) {
      if (!ligado()) return null;
      const m = /^data:(image\/[a-z]+);base64,(.+)$/i.exec(String(dataUrl || ''));
      if (!m) return null;
      const r = await chamar('POST', '/upload', { tenant: TEN, mime: m[1].toLowerCase(), base64: m[2] });
      return r.url || null;
    },
  };

  window.SYNC = SYNC;
  window.ligarServidor = async () => {
    const chave = (document.getElementById('chaveServidor') || {}).value || '';
    try {
      await SYNC.ligar(chave);
      if (typeof sessao !== 'undefined' && !sessao && typeof guardarSessao === 'function') {
        /* A chave de administração também dá acesso master ao painel. */
        sessao = { email:'admin', nome:'Admin', papel:'master' };
        guardarSessao();
      }
      if (typeof renderAdmin === 'function') renderAdmin();
    }
    catch (e) { toastar('Não ligou: ' + e.message); }
  };
  window.desligarServidor = () => { SYNC.desligar(); };
  window.ativarNotificacoes = async () => {
    try { await SYNC.ativarPush(); }
    catch (e) { toastar(String(e.message || e)); }
    if (typeof renderAdmin === 'function') renderAdmin();
  };

  /* Ao arrancar: se já houver sessão do servidor, atualiza os dados em segundo plano. */
  if (ligado()) setTimeout(() => SYNC.puxarTudo(), 300);
})();
