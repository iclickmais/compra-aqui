// Teste de fumo do frontend com jsdom: renderiza a app e verifica o escape de HTML.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function montar() {
  return new JSDOM(html, {
    url: 'https://loja.test/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
}

test('frontend: renderiza o menu, as categorias e a marca', () => {
  const dom = montar();
  const doc = dom.window.document;
  assert.equal(doc.querySelectorAll('#grelha .prato').length, 16);
  assert.equal(doc.querySelectorAll('#categorias .chip').length, 6);
  assert.equal(doc.querySelector('.logo-wrap').getAttribute('aria-label'), 'Compra Aqui');
  dom.window.close();
});

test('frontend: nomes do menu são escapados (sem XSS)', () => {
  const dom = montar();
  const w = dom.window;
  w.__menuTeste = [{ id: 'x', cat: 'Roupas', nome: '<img src=x onerror="window.__xss=1">', desc: '<b>desc</b>', preco: 1000 }];
  w.eval('menu = window.__menuTeste; renderMenu();');

  const doc = w.document;
  assert.equal(doc.querySelectorAll('#grelha .prato').length, 1);
  assert.equal(doc.querySelector('#grelha h3').textContent, '<img src=x onerror="window.__xss=1">');
  assert.equal(doc.querySelector('#grelha img'), null);
  assert.equal(w.__xss, undefined);
  w.close();
});

test('frontend: abrir produto e adicionar ao carrinho', () => {
  const dom = montar();
  const doc = dom.window.document;
  doc.querySelector('#grelha .prato').click();
  assert.ok(doc.getElementById('folhaProduto').classList.contains('ativa'));
  doc.getElementById('produtoAdicionar').click();
  assert.equal(doc.getElementById('badgeCarrinho').textContent, '1');
  assert.equal(doc.getElementById('badgeCarrinho').hidden, false);
  dom.window.close();
});

test('frontend: master vê a plataforma e entra na loja quando quer', () => {
  const dom = montar();
  const w = dom.window;
  const doc = w.document;
  w.localStorage.setItem('compraaqui_sessao', JSON.stringify({ email: 'dono@loja.ao', nome: 'Dono', papel: 'master' }));
  w.eval("sessao = JSON.parse(localStorage.getItem(K('sessao'))); mudarEcra('ecraAdmin');");
  // Por omissão, o dono da plataforma vê só Lojas.
  assert.deepEqual([...doc.querySelectorAll('.adm-tabs button')].map(b => b.textContent), ['Lojas']);
  assert.ok(doc.body.textContent.includes('Criar nova loja'));

  // Ao entrar na loja, vê o painel completo.
  w.eval("modoPlataforma = false; abaAdmin = 'marketing'; renderAdmin();");
  assert.ok(doc.querySelector('.mk-hero'));
  assert.ok(doc.body.textContent.includes('15 000 Kz'));
  assert.ok(doc.body.textContent.includes('Estimativa de alcance'));
  assert.ok(doc.body.textContent.includes('Agente de WhatsApp'));
  w.close();
});

test('frontend: dono vê Estatísticas, Menu, Clube e Stock no topo', () => {
  const dom = montar();
  const w = dom.window;
  const doc = w.document;
  w.localStorage.setItem('compraaqui_sessao', JSON.stringify({ email: 'dono@loja.ao', nome: 'Dono', papel: 'admin' }));
  w.eval("sessao = JSON.parse(localStorage.getItem(K('sessao'))); mudarEcra('ecraAdmin');");
  const tabs = [...doc.querySelectorAll('.adm-tabs button')].map(b => b.textContent);
  assert.deepEqual(tabs, ['Estatísticas', 'Menu', 'Clube', 'Stock']);
  w.close();
});

test('frontend: rodapé do dono tem Menu, Pedidos, Marketing, Equipa e Definições', () => {
  const dom = montar();
  const w = dom.window;
  const doc = w.document;
  w.localStorage.setItem('compraaqui_sessao', JSON.stringify({ email: 'dono@loja.ao', nome: 'Dono', papel: 'admin' }));
  w.eval("sessao = JSON.parse(localStorage.getItem(K('sessao'))); renderNav();");
  const botoes = [...doc.querySelectorAll('#navPrincipal button')].map(b => b.textContent.trim());
  assert.deepEqual(botoes, ['Menu', 'Pedidos', 'Marketing', 'Equipa', 'Definições']);
  w.close();
});

test('frontend: rodapé do cliente mantém Menu, Pedidos, Clube, Info', () => {
  const dom = montar();
  const botoes = [...dom.window.document.querySelectorAll('#navPrincipal button')].map(b => b.textContent.trim());
  assert.deepEqual(botoes, ['Menu', 'Pedidos', 'Clube', 'Info']);
  dom.window.close();
});

test('frontend: cartão do clube em cashback mostra o saldo em Kz', () => {
  const dom = montar();
  const w = dom.window;
  const doc = w.document;
  w.eval("TENANTE.fidelidade = { modo:'cashback', cashback: 10 }; clube.carteira = 2500; clube.nome = 'Ana Silva'; mudarEcra('ecraClube');");
  assert.ok(doc.querySelector('.cc'));
  assert.ok(doc.body.textContent.includes('2 500 Kz'));
  assert.ok(doc.body.textContent.includes('Ana Silva'));
  assert.ok(doc.body.textContent.includes('AOA'));
  w.close();
});
