// Envio de notificações Web Push para o painel da loja.
const crypto = require('crypto');
const { listar, lerJSON, escreverJSON, apagar } = require('./blobstore');

function configurado() {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}
function webpush() {
  const w = require('web-push');
  w.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  return w;
}
const idSub = endpoint => crypto.createHash('sha1').update(String(endpoint)).digest('hex').slice(0, 20);

async function guardarSub(tenant, sub) {
  const chave = `tenants/${tenant}/push/${idSub(sub.endpoint)}`;
  await escreverJSON(chave, { endpoint: sub.endpoint, keys: sub.keys, criada: Date.now() });
  return chave;
}
async function apagarSub(tenant, endpoint) {
  await apagar(`tenants/${tenant}/push/${idSub(endpoint)}`);
}
async function enviarPush(tenant, dados) {
  if (!configurado()) return { enviados: 0 };
  const w = webpush();
  const nomes = await listar(`tenants/${tenant}/push`);
  let enviados = 0;
  for (const nome of nomes) {
    const s = await lerJSON(nome);
    if (!s || !s.endpoint) continue;
    try {
      await w.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(dados));
      enviados++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await apagar(nome);
    }
  }
  return { enviados };
}

module.exports = { configurado, guardarSub, apagarSub, enviarPush };
