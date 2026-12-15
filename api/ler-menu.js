// Lê um catálogo em foto e devolve o texto (Gemini).
const { lerCorpo, responder, metodoPermitido, exigirAdmin } = require('./_lib/http');

module.exports = async (req, res) => {
  if (!metodoPermitido(req, res, 'POST')) return;
  if (!exigirAdmin(req, res)) return;
  const chave = process.env.GEMINI_API_KEY;
  if (!chave) return responder(res, 500, { error: 'GEMINI_API_KEY não configurada' });
  const corpo = await lerCorpo(req);
  const base64 = String(corpo.base64 || '');
  const mime = String(corpo.mime || 'image/jpeg');
  if (!base64) return responder(res, 400, { error: 'Imagem vazia' });
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' + chave, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: 'Extrai TODO o texto deste catálogo de loja, linha a linha, mantendo nomes dos produtos e preços exatamente como aparecem. Responde apenas com o texto extraído.' },
          { inline_data: { mime_type: mime, data: base64 } },
        ] }],
      }),
    });
    const j = await r.json();
    if (!r.ok) return responder(res, 502, { error: (j.error && j.error.message) || 'Gemini falhou' });
    const texto = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n').trim();
    return responder(res, 200, { texto });
  } catch (e) {
    return responder(res, 500, { error: e.message });
  }
};
