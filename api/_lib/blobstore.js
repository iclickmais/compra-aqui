// Armazenamento de dados da COMPRA AQUI.
//
// Produção (Vercel): Vercel Blob.
//   - documentos JSON cifrados com AES-256-GCM (APP_SECRET) antes de irem para o Blob;
//   - fotos públicas em Blob.
// Desenvolvimento/local (sem BLOB_READ_WRITE_TOKEN): ficheiros em .dados/ e uploads/.
//
//  Um documento lógico é identificado por uma chave, ex.: "tenants/compraaqui/menu".
// No Blob fica em "tenants/compraaqui/menu.enc"; localmente em ".dados/tenants/compraaqui/menu.json".
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const emBlob = () => !!process.env.BLOB_READ_WRITE_TOKEN;
const dirLocal = () => process.env.DADOS_DIR || path.join(process.cwd(), '.dados');
const dirUploads = () => process.env.UPLOADS_DIR || path.join(process.cwd(), 'uploads');
const acessoBlob = () => process.env.BLOB_ACCESS || 'public';

function chaveCifra() {
  if (!process.env.APP_SECRET) throw new Error('APP_SECRET não configurado');
  return crypto.scryptSync(process.env.APP_SECRET, 'compraaqui-blob-v1', 32);
}
function cifrar(texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chaveCifra(), iv);
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), dados]).toString('base64');
}
function decifrar(b64) {
  const b = Buffer.from(b64, 'base64');
  const iv = b.subarray(0, 12), tag = b.subarray(12, 28), dados = b.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', chaveCifra(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(dados), d.final()]).toString('utf8');
}

function caminhoLocal(chave) {
  const base = path.resolve(dirLocal());
  const p = path.resolve(base, chave + '.json');
  if (p !== base && !p.startsWith(base + path.sep)) throw new Error('Chave inválida');
  return p;
}
function validarChave(chave) {
  if (typeof chave !== 'string' || !/^[a-z0-9][a-z0-9/_-]{0,180}$/i.test(chave)) throw new Error('Chave inválida');
}

async function sdkBlob() {
  return require('@vercel/blob');
}

async function lerConteudoBlob(nome) {
  const { get } = await sdkBlob();
  const r = await get(nome, { access: acessoBlob(), token: process.env.BLOB_READ_WRITE_TOKEN, useCache: false });
  if (!r) return null;
  const partes = [];
  for await (const c of r.stream) partes.push(c);
  return Buffer.concat(partes).toString('utf8');
}

async function lerJSON(chave) {
  validarChave(chave);
  if (!emBlob()) {
    try {
      return JSON.parse(await fsp.readFile(caminhoLocal(chave), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  const texto = await lerConteudoBlob(chave + '.enc');
  return texto == null ? null : JSON.parse(decifrar(texto));
}

async function escreverJSON(chave, valor) {
  validarChave(chave);
  const texto = JSON.stringify(valor);
  if (!emBlob()) {
    const p = caminhoLocal(chave);
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, texto, 'utf8');
    return;
  }
  const { put } = await sdkBlob();
  await put(chave + '.enc', cifrar(texto), {
    access: acessoBlob(),
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/octet-stream',
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
}

async function listar(prefixo) {
  validarChave(prefixo.replace(/\/$/, '') + '/');
  const pre = prefixo.endsWith('/') ? prefixo : prefixo + '/';
  if (!emBlob()) {
    const base = path.resolve(dirLocal());
    const dir = path.resolve(base, pre);
    const nomes = [];
    async function andar(d) {
      let entradas;
      try { entradas = await fsp.readdir(d, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
      for (const e of entradas) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) await andar(p);
        else if (e.name.endsWith('.json')) {
          nomes.push(path.relative(base, p).replace(/\.json$/, '').split(path.sep).join('/'));
        }
      }
    }
    await andar(dir);
    return nomes.sort();
  }
  const { list } = await sdkBlob();
  const nomes = [];
  let cursor;
  do {
    const r = await list({ prefix: pre, token: process.env.BLOB_READ_WRITE_TOKEN, cursor });
    r.blobs.forEach(b => nomes.push(b.pathname.replace(/\.enc$/, '')));
    cursor = r.cursor;
  } while (cursor);
  return nomes.sort();
}

async function apagar(chave) {
  validarChave(chave);
  if (!emBlob()) {
    try { await fsp.unlink(caminhoLocal(chave)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return;
  }
  const { del } = await sdkBlob();
  await del(chave + '.enc', { token: process.env.BLOB_READ_WRITE_TOKEN });
}

// Lê os últimos `limite` documentos de uma coleção (ex.: pedidos de um tenant).
// No Blob faz uma única listagem e descarrega em lotes, para não multiplicar operações.
async function lerColecao(prefixo, limite = 60) {
  const pre = prefixo.endsWith('/') ? prefixo : prefixo + '/';
  validarChave(pre);
  if (!emBlob()) {
    const nomes = await listar(pre);
    const docs = [];
    for (const n of nomes.slice(-500)) {
      const d = await lerJSON(n);
      if (d) docs.push(d);
    }
    return docs;
  }
  const { list } = await sdkBlob();
  const blobs = [];
  let cursor;
  do {
    const r = await list({ prefix: pre, token: process.env.BLOB_READ_WRITE_TOKEN, cursor });
    r.blobs.forEach(b => blobs.push(b));
    cursor = r.cursor;
  } while (cursor);
  blobs.sort((a, b) => new Date(a.uploadedAt || 0) - new Date(b.uploadedAt || 0));
  const alvo = blobs.slice(-limite);
  const docs = [];
  for (let i = 0; i < alvo.length; i += 10) {
    const lote = await Promise.all(alvo.slice(i, i + 10).map(async b => {
      try {
        const texto = await lerConteudoBlob(b.pathname);
        return texto == null ? null : JSON.parse(decifrar(texto));
      } catch { return null; }
    }));
    lote.forEach(d => { if (d) docs.push(d); });
  }
  return docs;
}

async function guardarFicheiro(chave, buffer, contentType) {
  validarChave(chave);
  const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' })[contentType] || 'bin';
  const nome = chave + '.' + ext;
  if (!emBlob()) {
    const base = path.resolve(dirUploads());
    const p = path.resolve(base, nome);
    if (!p.startsWith(base + path.sep)) throw new Error('Chave inválida');
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, buffer);
    return '/uploads/' + nome.split(path.sep).join('/');
  }
  const { put } = await sdkBlob();
  const r = await put(nome, buffer, {
    access: acessoBlob(),
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
  return r.url;
}

module.exports = { lerJSON, escreverJSON, lerColecao, listar, apagar, guardarFicheiro, emBlob };
