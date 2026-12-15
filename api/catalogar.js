// Função serverless da Vercel: cataloga produtos com a Groq.
// A chave vive em GROQ_API_KEY (variável de ambiente), nunca no browser.
const SISTEMA = 'Catalogas catálogos de lojas. Responde APENAS JSON: {"itens":[{"nome":"","cat":"Roupas|Cosméticos|Perfumes|Acessórios|Outros","desc":"","preco":0,"tag":""}]}. Preços em kwanzas como inteiro. Categoriza em português. Mantém os nomes originais dos produtos.';
const SISTEMA_COMPRAS = 'Catalogas listas de compras e faturas de lojas. Responde APENAS JSON: {"itens":[{"nome":"","qtd":0,"precoCompra":0}]}. Usa os nomes dos produtos como aparecem no documento (tecido, batom, perfume, embalagem...). qtd é a quantidade comprada (inteiro, mínimo 1). precoCompra é o preço unitário em kwanzas (inteiro, 0 se não souberes). Não inventes produtos.';
const { responder, metodoPermitido, exigirAdmin } = require('./_lib/http');

async function lerCorpo(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = '';
  for await (const c of req) raw += c;
  try { return JSON.parse(raw || '{}'); } catch { return {}; }
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'Método não permitido' }));
  }
  if (!exigirAdmin(req, res)) return;
  const chave = process.env.GROQ_API_KEY;
  if (!chave) {
    res.statusCode = 500;
    return res.end(JSON.stringify({ error: 'GROQ_API_KEY não configurada' }));
  }
  const corpo = await lerCorpo(req);
  const texto = String(corpo.texto || '').slice(0, 12000);
  const modelo = String(corpo.modelo || 'openai/gpt-oss-120b');
  const sistema = String(corpo.tipo || '') === 'compras' ? SISTEMA_COMPRAS : SISTEMA;
  if (!texto.trim()) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: 'Texto vazio' }));
  }
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + chave },
      body: JSON.stringify({
        model: modelo,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: sistema },
          { role: 'user', content: texto },
        ],
      }),
    });
    const j = await r.json();
    if (!r.ok) {
      res.statusCode = 502;
      return res.end(JSON.stringify({ error: (j.error && j.error.message) || 'Groq falhou' }));
    }
    const conteudo = JSON.parse(j.choices[0].message.content);
    res.statusCode = 200;
    return res.end(JSON.stringify({ itens: conteudo.itens || [] }));
  } catch (e) {
    res.statusCode = 500;
    return res.end(JSON.stringify({ error: e.message }));
  }
};
