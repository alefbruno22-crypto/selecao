// Galeria de demonstração (?g=demo, ?g=demo-ensaio, ?g=demo-fim, ?g=demo-encerrado).
// Usa fotos de exemplo do picsum.photos e guarda tudo só neste navegador.
(function () {
  function fotos(n, prefixo) {
    const out = [];
    for (let i = 1; i <= n; i++) {
      const num = String(i).padStart(4, '0');
      out.push([prefixo + '-' + num, 'demo' + i]);
    }
    return out;
  }
  const dia = 86400000;
  const base = {
    ok: true, estudio: 'InFoccus Fotografia', whatsapp: '5527999999999', pix: 'contato@exemplo.com',
    status: 'Em seleção', encerrado: false, finalizadoEm: null, sel: {}, por: '',
  };
  const demos = {
    'demo': Object.assign({}, base, {
      cliente: 'Ana & João', trabalho: 'Casamento', prazo: Date.now() + 12 * dia,
      produtos: [
        { i: 0, nome: 'Álbum 30x30', tipo: 'Álbum', limite: 40, preco: 25, info: 'Fotos que vão para o seu álbum' },
        { i: 1, nome: 'Revelação 15x21', tipo: 'Revelação', limite: 20, preco: 8, info: 'Fotos que serão impressas' },
        { i: 2, nome: 'Pôster', tipo: 'Pôster', limite: 1, preco: 0, info: 'A foto que vira pôster' },
      ],
      fotos: fotos(1200, 'Casamento-Ana-Joao'),
      secoes: [{ n: 'Making Off', i: 0 }, { n: 'Cerimônia', i: 300 }, { n: 'Recepção', i: 700 }],
    }),
    'demo-protegida': Object.assign({}, base, {
      cliente: 'Bia & Caio', trabalho: 'Ensaio', prazo: Date.now() + 12 * dia, protegida: true,
      produtos: [{ i: 0, nome: 'Ensaio — fotos editadas', tipo: 'Ensaio', limite: 15, preco: 30, info: 'Fotos que você tem direito no seu pacote' }],
      fotos: fotos(60, 'PreWedding'),
    }),
    'demo-ensaio': Object.assign({}, base, {
      cliente: 'Mariana Souza', trabalho: 'Ensaio', prazo: Date.now() + 2 * dia,
      produtos: [{ i: 0, nome: 'Ensaio — fotos editadas', tipo: 'Ensaio', limite: 15, preco: 30, info: 'Fotos que você tem direito no seu pacote' }],
      fotos: fotos(100, 'Ensaio-Mariana'),
    }),
    'demo-fim': Object.assign({}, base, {
      cliente: 'Carla Dias', trabalho: 'Aniversário', prazo: Date.now() + 5 * dia, status: 'Finalizado',
      finalizadoEm: Date.now() - dia, por: 'Carla',
      produtos: [{ i: 0, nome: 'Álbum 20x20', tipo: 'Álbum', limite: 10, preco: 20, info: '' }],
      fotos: fotos(400, 'Aniversario-Carla'),
      sel: { '0': [3, 8, 15, 22, 40, 41, 77, 90, 120, 200, 201, 305] },
    }),
    'demo-encerrado': Object.assign({}, base, {
      cliente: 'Pedro Lima', trabalho: 'Aniversário', prazo: Date.now() - 2 * dia, encerrado: true,
      produtos: [{ i: 0, nome: 'Álbum 20x20', tipo: 'Álbum', limite: 30, preco: 20, info: '' }],
      fotos: fotos(500, 'Aniversario-Pedro'),
    }),
  };
  window.SELECAO_DEMO = {
    tem: function (t) { return Object.prototype.hasOwnProperty.call(demos, t); },
    dados: function (t) {
      const d = JSON.parse(JSON.stringify(demos[t]));
      try {
        const s = JSON.parse(localStorage.getItem('demo_srv_' + t) || 'null');
        if (s) Object.assign(d, s);
      } catch (e) { /* ignora */ }
      return d;
    },
    salvar: function (t, parcial) {
      let s = {};
      try { s = JSON.parse(localStorage.getItem('demo_srv_' + t) || '{}') || {}; } catch (e) { s = {}; }
      localStorage.setItem('demo_srv_' + t, JSON.stringify(Object.assign(s, parcial)));
    },
    thumb: function (id) { return 'https://picsum.photos/seed/infoccus' + id.slice(4) + '/480/480'; },
    grande: function (id) {
      const n = Number(id.slice(4));
      return n % 3 === 0
        ? 'https://picsum.photos/seed/infoccus' + n + '/1067/1600'
        : 'https://picsum.photos/seed/infoccus' + n + '/1600/1067';
    },
  };
})();
