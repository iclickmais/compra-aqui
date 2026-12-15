// GET  /api/equipa?tenant=       (admin)  -> equipa sem segredos
// POST /api/equipa { acao:'criar-master', nome, email, senha }  (só se não houver equipa)
// POST /api/equipa { acao:'mudar-senha', senhaAtual, novaSenha } (membro autenticado)
// PUT  /api/equipa { equipa }     (admin da loja) -> cria/atualiza membros (senha opcional)
const { lerJSON, escreverJSON } = require('./_lib/blobstore');
const { lerCorpo, responder, metodoPermitido, tenantDe, exigirAdmin, exigirTenant } = require('./_lib/http');
const { criarToken, hashSenha, senhaConfere, clienteDe } = require('./_lib/auth');

const texto = (v, n) => String(v === null || v === undefined ? '' : v).slice(0, n);
const PAPEIS = ['master', 'admin', 'armazem'];
const publico = e => ({ nome: e.nome, email: e.email, papel: e.papel, convite: e.convite, temSenha: !!e.senhaHash, deveMudarSenha: !!e.deveMudarSenha });
const novoConvite = () => 'KZ-' + Math.floor(1000 + Math.random() * 9000);

module.exports = async (req, res) => {
  if (!metodoPermitido(req, res, 'GET', 'POST', 'PUT')) return;
  const corpo = ['POST', 'PUT'].includes(req.method) ? await lerCorpo(req) : {};
  const tenant = tenantDe(req, corpo);
  if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });
  const chave = `tenants/${tenant}/equipa`;
  const acao = String(corpo.acao || '');

  // Mudar a própria senha (primeiro acesso ou de propósito).
  if (req.method === 'POST' && acao === 'mudar-senha') {
    if (!exigirAdmin(req, res)) return;
    if (!exigirTenant(req, res, tenant)) return;
    const c = clienteDe(req);
    const atual = (await lerJSON(chave)) || [];
    const m = atual.find(e => e.email === c.email);
    if (!m) return responder(res, 404, { error: 'Conta não encontrada' });
    if (!senhaConfere(corpo.senhaAtual, m.senhaSalt, m.senhaHash)) return responder(res, 401, { error: 'Senha atual incorreta' });
    const novaSenha = String(corpo.novaSenha || '');
    if (novaSenha.length < 6) return responder(res, 400, { error: 'A nova senha precisa de 6 caracteres' });
    const { salt, hash } = hashSenha(novaSenha);
    m.senhaSalt = salt;
    m.senhaHash = hash;
    m.deveMudarSenha = false;
    await escreverJSON(chave, atual);
    return responder(res, 200, { ok: true });
  }

  // Primeira conta master (só quando a equipa ainda não existe e com a chave de admin).
  if (req.method === 'POST') {
    if (acao !== 'criar-master') return responder(res, 400, { error: 'Ação inválida' });
    const atual = (await lerJSON(chave)) || [];
    if (atual.length) return responder(res, 409, { error: 'Já existe equipa nesta loja. Entra com a tua conta.' });
    if (!exigirAdmin(req, res)) return;
    if (!exigirTenant(req, res, tenant)) return;
    const nome = texto(corpo.nome, 60).trim();
    const email = texto(corpo.email, 120).trim().toLowerCase();
    const senha = String(corpo.senha || '');
    if (!nome || !email || senha.length < 6) return responder(res, 400, { error: 'Nome, email e senha (mín. 6 caracteres) são obrigatórios' });
    const { salt, hash } = hashSenha(senha);
    const membro = { nome, email, papel: 'master', convite: novoConvite(), senhaSalt: salt, senhaHash: hash, deveMudarSenha: false };
    await escreverJSON(chave, [membro]);
    return responder(res, 201, {
      equipa: [publico(membro)],
      token: criarToken({ email, papel: 'master', tenant }),
      nome,
      papel: 'master',
    });
  }

  if (req.method === 'GET') {
    if (!exigirAdmin(req, res)) return;
    if (!exigirTenant(req, res, tenant)) return;
    const equipa = (await lerJSON(chave)) || [];
    return responder(res, 200, { equipa: equipa.map(publico) });
  }

  // PUT: o dono (admin) gere a equipa da própria loja; o master pode tudo.
  if (!exigirAdmin(req, res)) return;
  if (!exigirTenant(req, res, tenant)) return;
  if (!Array.isArray(corpo.equipa) || corpo.equipa.length > 50) return responder(res, 400, { error: 'Equipa inválida' });
  const c = clienteDe(req);
  const anterior = (await lerJSON(chave)) || [];
  const nova = corpo.equipa.map(e => {
    const email = texto(e && e.email, 120).trim().toLowerCase();
    const base = {
      nome: texto(e && e.nome, 60).trim(),
      email,
      papel: PAPEIS.includes(e && e.papel) ? e.papel : 'admin',
      convite: texto(e && e.convite, 20).toUpperCase() || novoConvite(),
    };
    if (e && e.senha) {
      const { salt, hash } = hashSenha(String(e.senha));
      return { ...base, senhaSalt: salt, senhaHash: hash, deveMudarSenha: true };
    }
    const velho = anterior.find(a => a.email === email);
    if (velho && velho.senhaHash) return { ...base, senhaSalt: velho.senhaSalt, senhaHash: velho.senhaHash, deveMudarSenha: !!velho.deveMudarSenha };
    return base;
  }).filter(e => e.email);

  // Quem não é master não pode criar, remover ou alterar contas master.
  if (c.papel !== 'master') {
    const mastersAntes = anterior.filter(x => x.papel === 'master');
    for (const m of mastersAntes) {
      const n = nova.find(x => x.email === m.email);
      if (!n || n.papel !== 'master' || (n.senhaHash && n.senhaHash !== m.senhaHash)) {
        return responder(res, 403, { error: 'Só o master da plataforma gere contas master' });
      }
    }
    if (nova.some(x => x.papel === 'master' && !mastersAntes.find(m => m.email === x.email))) {
      return responder(res, 403, { error: 'Só o master da plataforma cria contas master' });
    }
  }

  await escreverJSON(chave, nova);
  return responder(res, 200, { ok: true, equipa: nova.map(publico) });
};
