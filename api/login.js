// POST /api/login { email?, senha, tenant? } -> { token, nome, papel }
// Com email entra uma conta da equipa; só com senha entra a chave de administração.
const { senhaCorreta, senhaConfere, criarToken } = require('./_lib/auth');
const { lerJSON, listar } = require('./_lib/blobstore');
const { lerCorpo, responder, metodoPermitido, tenantDe } = require('./_lib/http');
const { limitar } = require('./_lib/limite');

module.exports = async (req, res) => {
  if (!metodoPermitido(req, res, 'POST')) return;
  if (!limitar(req, res, { rota: 'login', max: 8, minutos: 10 })) return;
  if (!process.env.APP_SECRET || !process.env.ADMIN_PASSWORD) {
    return responder(res, 503, { error: 'Servidor sem APP_SECRET/ADMIN_PASSWORD configurados' });
  }
  const corpo = await lerCorpo(req);
  const tenant = tenantDe(req, corpo);
  if (!tenant) return responder(res, 400, { error: 'Tenant inválido' });

  const email = String(corpo.email || '').trim().toLowerCase();
  if (email) {
    const m = await encontrarMembro(tenant, email);
    if (!m || !senhaConfere(corpo.senha, m.senhaSalt, m.senhaHash)) {
      return responder(res, 401, { error: 'Email ou senha incorretos' });
    }
    const papel = m.papel || 'admin';
    return responder(res, 200, {
      token: criarToken({ email: m.email, papel, tenant }),
      nome: m.nome || m.email,
      papel,
      deveMudarSenha: !!m.deveMudarSenha,
    });
  }

  if (!senhaCorreta(corpo.senha)) return responder(res, 401, { error: 'Chave de administração incorreta' });
  return responder(res, 200, {
    token: criarToken({ email: 'admin', papel: 'master', tenant }),
    nome: 'Admin',
    papel: 'master',
    deveMudarSenha: false,
  });
};

// O master da plataforma pode entrar em qualquer loja, mesmo que a conta
// pertença à equipa de outra.
async function encontrarMembro(tenant, email) {
  const equipa = (await lerJSON(`tenants/${tenant}/equipa`)) || [];
  const local = equipa.find(e => e.email === email);
  if (local) return local;
  const nomes = await listar('tenants');
  const docs = [...new Set(nomes.filter(n => /\/equipa$/.test(n)))];
  for (const nome of docs) {
    const lista = (await lerJSON(nome)) || [];
    const master = lista.find(e => e.email === email && e.papel === 'master');
    if (master) return master;
  }
  return null;
}
