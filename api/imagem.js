// POST /api/imagem { acao: 'gerar' | 'buscar', prompt?, q? }  (admin)
// Junta a geração de imagens (Gemini) e a busca de fotos (Unsplash).
const { lerCorpo, responder, metodoPermitido, exigirAdmin } = require('./_lib/http');

module.exports = async (req, res) => {
  if (!metodoPermitido(req, res, 'POST')) return;
  if (!exigirAdmin(req, res)) return;
  const corpo = await lerCorpo(req);
  const acao = String(corpo.acao || 'gerar');
  if (acao === 'buscar') return buscar(corpo, res);
  return gerar(corpo, res);
};

async function gerar(corpo, res) {
  const chave = process.env.GEMINI_API_KEY;
  if (!chave) return responder(res, 500, { error: 'GEMINI_API_KEY não configurada' });
  const pedido = String(corpo.prompt || '').slice(0, 600);
  if (!pedido.trim()) return responder(res, 400, { error: 'Prompt vazio' });
  const modelo = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + modelo + ':generateContent?key=' + chave, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'Fotografia de produto profissional para catálogo de loja: ' + pedido + '. Fundo escuro elegante, luz quente, alta qualidade, sem texto.' }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
      }),
    });
    const j = await r.json();
    if (!r.ok) return responder(res, 502, { error: (j.error && j.error.message) || 'Gemini falhou' });
    const parte = (j.candidates?.[0]?.content?.parts || []).find(p => p.inlineData || p.inline_data);
    const dados = parte?.inlineData || parte?.inline_data;
    if (!dados) return responder(res, 502, { error: 'Sem imagem na resposta' });
    return responder(res, 200, { base64: dados.data, mime: dados.mimeType || dados.mime_type || 'image/png' });
  } catch (e) {
    return responder(res, 500, { error: e.message });
  }
}

async function buscar(corpo, res) {
  const q = String(corpo.q || '').slice(0, 80);
  if (!q.trim()) return responder(res, 400, { error: 'Consulta vazia' });
  const chave = process.env.UNSPLASH_ACCESS_KEY;
  if (!chave) return responder(res, 503, { error: 'UNSPLASH_ACCESS_KEY não configurada' });
  try {
    const r = await fetch('https://api.unsplash.com/search/photos?per_page=6&content_filter=high&query=' + encodeURIComponent(q), {
      headers: { Authorization: 'Client-ID ' + chave, 'Accept-Version': 'v1' },
    });
    const j = await r.json();
    if (!r.ok) return responder(res, 502, { error: (j.errors && j.errors[0]) || 'Unsplash falhou' });
    const urls = (j.results || []).map(x => x.urls && (x.urls.small || x.urls.regular)).filter(Boolean);
    return responder(res, 200, { urls });
  } catch (e) {
    return responder(res, 500, { error: e.message });
  }
}
