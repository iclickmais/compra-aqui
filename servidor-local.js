// Servidor local de desenvolvimento da COMPRA AQUI (sem Vercel CLI).
//   npm run dev   ->  http://localhost:8080
// Serve os ficheiros estáticos, as funções de /api e /uploads.
// Guarda os dados em .dados/ (em produção vão para o Vercel Blob).
const http = require('http');
const fs = require('fs');
const path = require('path');

// Carrega .env (sem dependências).
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const linha of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(linha);
    if (m && !linha.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const PORT = +process.env.PORT || 8080;
const RAIZ = __dirname;
const MIMES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.css': 'text/css',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon',
};

function dentroDe(base, alvo) {
  return alvo === base || alvo.startsWith(base + path.sep);
}

function servirFicheiro(res, ficheiro) {
  fs.stat(ficheiro, (erro, st) => {
    if (erro || !st.isFile()) { res.statusCode = 404; return res.end('Não encontrado'); }
    res.setHeader('Content-Type', MIMES[path.extname(ficheiro).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    fs.createReadStream(ficheiro).pipe(res);
  });
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const caminho = decodeURIComponent(url.pathname);

  // API: /api/nome.js -> api/nome.js
  if (caminho.startsWith('/api/')) {
    const nome = caminho.slice(5).replace(/\/+$/, '');
    const ficheiro = path.resolve(RAIZ, 'api', nome + '.js');
    if (!dentroDe(path.join(RAIZ, 'api'), ficheiro) || !fs.existsSync(ficheiro)) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ error: 'Endpoint não encontrado' }));
    }
    req.query = Object.fromEntries(url.searchParams);
    try {
      await require(ficheiro)(req, res);
    } catch (e) {
      console.error(e);
      if (!res.writableEnded) { res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
    }
    return;
  }

  // Uploads locais
  if (caminho.startsWith('/uploads/')) {
    const ficheiro = path.resolve(RAIZ, 'uploads', caminho.slice(9));
    if (!dentroDe(path.join(RAIZ, 'uploads'), ficheiro)) { res.statusCode = 403; return res.end(); }
    return servirFicheiro(res, ficheiro);
  }

  // Estáticos
  const relativo = caminho === '/' ? 'index.html' : caminho.slice(1);
  const ficheiro = path.resolve(RAIZ, relativo);
  if (!dentroDe(RAIZ, ficheiro)) { res.statusCode = 403; return res.end(); }
  servirFicheiro(res, ficheiro);
});

servidor.listen(PORT, () => {
  console.log(`COMPRA AQUI em http://localhost:${PORT}`);
  console.log(process.env.BLOB_READ_WRITE_TOKEN ? 'Dados: Vercel Blob' : 'Dados: .dados/ (local)');
});
