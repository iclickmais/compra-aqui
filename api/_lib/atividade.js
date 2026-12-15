// Registo de atividade por loja (mostrado no painel e nas notificações).
const { escreverJSON, lerColecao } = require('./blobstore');

async function registar(tenant, tipo, txt, extra = {}) {
  try {
    const d = Date.now();
    const id = String(d).padStart(13, '0') + '-' + Math.random().toString(36).slice(2, 7);
    await escreverJSON(`tenants/${tenant}/eventos/${id}`, { d, tipo, txt: String(txt).slice(0, 200), ...extra });
  } catch (e) { /* a atividade nunca bloqueia a ação */ }
}

async function listar(tenant, n = 30) {
  const docs = await lerColecao(`tenants/${tenant}/eventos`, n);
  return docs.sort((a, b) => (b.d || 0) - (a.d || 0));
}

module.exports = { registar, listar };
