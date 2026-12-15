// Extrai texto de catálogos em PDF, DOCX, PPTX, TXT, MD, CSV, JSON.
// POST { base64, tipo } -> { texto }
const mammoth = require('mammoth');
const JSZip = require('jszip');
const { exigirAdmin } = require('./_lib/http');

function lerCorpo(req) {
  if (req.body) {
    try { return Promise.resolve(typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body); }
    catch { return Promise.resolve({}); }
  }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); }
    });
  });
}

async function extrairPptx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const slides = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => {
      const na = +a.match(/slide(\d+)/)[1], nb = +b.match(/slide(\d+)/)[1];
      return na - nb;
    });
  const partes = [];
  for (const nome of slides) {
    const xml = await zip.files[nome].async('string');
    const textos = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]);
    if (textos.length) partes.push(textos.join('\n'));
  }
  return partes.join('\n\n');
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ error: 'Método não permitido' })); }
  if (!exigirAdmin(req, res)) return;
  const corpo = await lerCorpo(req);
  const base64 = String(corpo.base64 || '');
  const tipo = String(corpo.tipo || '').toLowerCase();
  if (!base64) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'Ficheiro vazio' })); }
  const buffer = Buffer.from(base64, 'base64');
  try {
    let texto = '';
    if (tipo === 'pdf') {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const r = await extractText(pdf, { mergePages: true });
      texto = Array.isArray(r.text) ? r.text.join('\n') : r.text;
    }
    else if (tipo === 'docx' || tipo === 'doc') texto = (await mammoth.extractRawText({ buffer })).value;
    else if (tipo === 'pptx') texto = await extrairPptx(buffer);
    else texto = buffer.toString('utf8');
    res.statusCode = 200;
    return res.end(JSON.stringify({ texto: texto.slice(0, 20000) }));
  } catch (e) {
    res.statusCode = 500;
    return res.end(JSON.stringify({ error: e.message }));
  }
};
