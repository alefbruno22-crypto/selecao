(function () {
  'use strict';

  const CFG = window.SELECAO_CONFIG || {};
  const DEMO = window.SELECAO_DEMO;
  const $ = (id) => document.getElementById(id);
  const T = (new URLSearchParams(location.search).get('g') || '').trim();
  const EH_DEMO = !!(DEMO && DEMO.tem(T));
  const CORES = ['#c08a5b', '#4f6f8f', '#6c7d3e', '#8d5272'];
  const DIA = 86400000;
  const TZ = 'America/Sao_Paulo';
  const LS_FILA = 'sel_fila_' + T;
  const LS_ATIVO = 'sel_ativo_' + T;
  const LS_NOME = 'sel_nome';

  const S = {
    d: null,          // dados da galeria
    sel: {},          // { produtoIndex: Set(idxFoto) }
    ativo: 0,         // produto ativo
    filtro: 'todas',
    fila: [],         // operações ainda não salvas no servidor
    enviando: false,
    timer: null,
    somenteLeitura: false,
    tiles: [],
    visiveis: [],
    lb: -1,
  };

  /* ───────────── utilidades ───────────── */

  function el(tag, attrs, filhos) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else if (k === 'style') e.setAttribute('style', attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    (filhos || []).forEach((f) => f && e.appendChild(typeof f === 'string' ? document.createTextNode(f) : f));
    return e;
  }
  // localStorage pode estar bloqueado (modo privado, navegador de dentro de apps): nunca deixa travar
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sem armazenamento */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* idem */ } },
  };
  const moeda = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  function numeroFoto(i) {
    const nome = S.d.fotos[i][0];
    // "Casamento-Ana-0012" → "0012"; nomes sem numeração final longa (ex.: "GZ9A7028-2") aparecem inteiros
    const m = String(nome).match(/(\d{3,})$/);
    return m ? m[1] : String(nome);
  }
  function urlThumb(id) { return EH_DEMO ? DEMO.thumb(id) : 'https://lh3.googleusercontent.com/d/' + id + '=w480'; }
  function urlGrande(id) { return EH_DEMO ? DEMO.grande(id) : 'https://lh3.googleusercontent.com/d/' + id + '=w1600'; }
  function urlReserva(id, w) { return 'https://drive.google.com/thumbnail?id=' + id + '&sz=w' + w; }

  function dataLonga(ms) {
    return new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ }).format(ms);
  }
  function dataCurta(ms) {
    return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: TZ }).format(ms);
  }
  // dias de calendário (horário de Brasília) entre hoje e o dia do prazo: 0 = hoje é o último dia
  function chaveDia(ms) {
    const p = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: TZ }).format(ms).split('-');
    return Date.UTC(+p[0], +p[1] - 1, +p[2]);
  }
  function diasRestantes() {
    return Math.round((chaveDia(S.d.prazo) - chaveDia(Date.now())) / DIA);
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('visivel');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('visivel'), 3600);
  }

  function mostrar(tela) {
    ['carregando', 'inicio', 'galeria', 'revisao', 'fim'].forEach((n) => { $('tela-' + n).hidden = n !== tela; });
    window.scrollTo(0, 0);
  }

  function erroFatal(msg, tentar) {
    mostrar('carregando');
    const p = $('carregando-msg');
    p.textContent = msg;
    if (tentar) {
      p.appendChild(el('br'));
      const b = el('button', { class: 'botao botao-linha', style: 'margin-top:20px', text: 'Tentar de novo' });
      b.onclick = () => location.reload();
      p.appendChild(b);
    }
    // em qualquer erro, um jeito de falar com o estúdio
    const wa = String(CFG.WHATSAPP || '').replace(/\D/g, '');
    if (wa) {
      p.appendChild(el('br'));
      p.appendChild(el('a', {
        class: 'botao', style: 'margin-top:14px', target: '_blank', rel: 'noopener',
        href: 'https://wa.me/' + wa + '?text=' + encodeURIComponent('Olá! Não consegui abrir o link das fotos: ' + location.href),
        text: 'Falar com a InFoccus no WhatsApp',
      }));
    }
  }

  const prod = (pi) => S.d.produtos.find((p) => p.i === pi);
  const qtd = (pi) => S.sel[pi].size;
  const extras = (p) => Math.max(0, qtd(p.i) - p.limite);
  const totalExtras = () => S.d.produtos.reduce((t, p) => t + extras(p) * (p.preco || 0), 0);
  const totalEscolhidas = () => S.d.produtos.reduce((t, p) => t + qtd(p.i), 0);

  /* ───────────── início ───────────── */

  async function iniciar() {
    if (!T) return erroFatal('Link incompleto. Confira o link que a InFoccus enviou para você.');
    let d;
    try {
      if (EH_DEMO) { await dormir(300); d = DEMO.dados(T); }
      else {
        if (!CFG.API_URL) throw new Error('sem API');
        const r = await fetch(CFG.API_URL + '?a=g&t=' + encodeURIComponent(T));
        d = await r.json();
      }
    } catch (e) {
      return erroFatal('Não consegui abrir suas fotos agora. Confira sua internet e tente de novo.', true);
    }
    if (!d || !d.ok) return erroFatal((d && d.erro) || 'Galeria não encontrada.');
    if (!d.produtos.length || !d.fotos.length) return erroFatal('Essa galeria ainda não está pronta.');

    S.d = d;
    S.somenteLeitura = d.status === 'Finalizado' || d.encerrado;
    aplicarServidor(d.sel);
    if (!S.somenteLeitura) {
      try { S.fila = JSON.parse(ls.get(LS_FILA) || '[]'); } catch (e) { S.fila = []; }
      aplicarFila();
      if (S.fila.length) agendarEnvio(300);
    }
    const ativoSalvo = Number(ls.get(LS_ATIVO));
    S.ativo = prod(ativoSalvo) ? ativoSalvo : d.produtos[0].i;

    document.title = 'Escolha suas fotos · ' + d.cliente;
    montarInicio();
    montarGaleria();

    if (d.status === 'Finalizado') mostrarFim('final');
    else if (d.encerrado) mostrarFim('encerrado');
    else mostrar('inicio');
  }

  function montarInicio() {
    const d = S.d;
    iniciarFundo();

    $('prazo-data').textContent = 'até ' + dataLonga(d.prazo) + ', às 23h59';
    const dias = diasRestantes();
    const faltam = $('prazo-faltam');
    if (dias <= 0) faltam.textContent = 'Hoje é o último dia!';
    else if (dias === 1) faltam.textContent = 'Amanhã é o último dia';
    else faltam.textContent = 'faltam ' + dias + ' dias';
    $('prazo-bloco').classList.toggle('urgente', dias <= 3);

    $('inicio-nome').textContent = d.cliente;
    const ul = $('inicio-produtos');
    ul.textContent = '';
    d.produtos.forEach((p) => {
      ul.appendChild(el('li', null, [
        el('span', { class: 'ponto', style: 'background:' + CORES[p.i % 4] }),
        el('span', { class: 'li-nome' }, [
          p.nome,
          p.info ? el('small', { class: 'li-info', text: p.info }) : null,
          p.preco > 0 ? el('small', { text: (p.limite === 1 ? 'extra: ' : 'foto extra: ') + moeda(p.preco) + ' cada' }) : null,
        ]),
        el('span', { class: 'li-qtd', text: plural(p.limite, 'foto', 'fotos') }),
      ]));
    });

    // como funciona — escrito para quem nunca usou
    const passos = ['Toque no círculo ◯ no canto da foto para escolher. Tocando na foto, ela abre grande.'];
    if (d.produtos.length > 1) passos.push('Primeiro escolha as fotos de ' + d.produtos[0].nome + '. Depois toque no nome do próximo (' +
      d.produtos.slice(1).map((p) => p.nome).join(', ') + ') lá em cima para escolher as fotos dele.');
    passos.push('Pode escolher menos fotos que o pacote' + (d.produtos.some((p) => p.preco > 0) ? '; passar do pacote tem custo por foto extra.' : '.'));
    passos.push('Quem tiver este link também pode escolher e desmarcar — combinem entre vocês.');
    const ol = $('inicio-passos');
    ol.textContent = '';
    passos.forEach((t) => ol.appendChild(el('li', { text: t })));
    const n = totalEscolhidas();
    $('btn-comecar').textContent = n ? 'Continuar escolhendo' : 'Começar a escolher';
    $('inicio-dica').textContent = n
      ? 'Você já escolheu ' + plural(n, 'foto', 'fotos') + '. Está tudo salvo.'
      : plural(d.fotos.length, 'foto', 'fotos') + ' esperando por você.';
  }

  /* Fundo da tela inicial: uma foto aleatória da galeria, trocando sozinha
     a cada ~6 s com fade suave (duas camadas que se revezam). */
  function iniciarFundo() {
    const fotos = S.d.fotos;
    const camadas = [$('inicio-fundo'), $('inicio-fundo-2')];
    const reduzir = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let vez = 0, ultima = -1;
    const sortear = () => {
      if (fotos.length < 2) return 0;
      let i;
      do { i = Math.floor(Math.random() * fotos.length); } while (i === ultima);
      return (ultima = i);
    };
    const trocar = () => {
      if ($('tela-inicio').hidden) return; // só troca enquanto a tela inicial está aberta
      const img = new Image();
      img.onload = () => {
        const nova = camadas[vez], velha = camadas[1 - vez];
        nova.style.backgroundImage = 'url("' + img.src + '")';
        nova.classList.remove('pronto');
        void nova.offsetWidth; // reinicia o zoom lento
        nova.classList.add('pronto');
        velha.classList.remove('pronto');
        vez = 1 - vez;
      };
      img.src = urlGrande(fotos[sortear()][1]);
    };
    trocar();
    if (!reduzir && fotos.length > 1) setInterval(trocar, 6500);
  }

  /* ───────────── galeria ───────────── */

  // seções = subpastas do Drive ("Making Off", "Cerimônia"...); [] se a galeria não tem pastas
  function secoes() {
    const s = (S.d.secoes || []).filter((x) => x && x.i < S.d.fotos.length);
    return s.length > 1 ? s.map((x, k) => ({ nome: x.n, ini: x.i, fim: k + 1 < s.length ? s[k + 1].i : S.d.fotos.length })) : [];
  }

  function montarGaleria() {
    const d = S.d;
    $('pilula-prazo').textContent = 'Prazo ' + dataCurta(d.prazo);
    $('pilula-prazo').classList.toggle('urgente', diasRestantes() <= 3 && !S.somenteLeitura);

    const cont = $('produtos');
    cont.textContent = '';
    d.produtos.forEach((p) => {
      const b = el('button', { class: 'chip', role: 'tab', 'data-p': p.i }, [
        el('i', { style: 'background:' + CORES[p.i % 4] }),
        el('span', { text: p.nome }),
        el('b', { 'data-cont': p.i }),
      ]);
      b.onclick = () => trocarProduto(p.i);
      cont.appendChild(b);
    });
    if (d.produtos.length === 1) cont.classList.add('unico');
    $('topo-ajuda').textContent = d.produtos.length > 1
      ? 'Escolhendo para (toque no nome para trocar):'
      : 'Escolhendo para:';

    const grade = $('grade');
    grade.textContent = '';
    grade.classList.toggle('leitura', S.somenteLeitura);
    const frag = document.createDocumentFragment();
    S.secoes = secoes();
    const inicioDe = {};
    S.secoes.forEach((s, k) => { inicioDe[s.ini] = k; });
    S.tiles = d.fotos.map((f, i) => {
      if (inicioDe[i] != null) {
        const s = S.secoes[inicioDe[i]];
        s.el = el('h2', { class: 'secao', id: 'secao-' + inicioDe[i] }, [
          el('span', { text: s.nome }),
          el('small', { text: plural(s.fim - s.ini, 'foto', 'fotos') }),
        ]);
        frag.appendChild(s.el);
      }
      const num = numeroFoto(i);
      const fig = el('figure', { class: 'foto', 'data-i': i }, [
        el('img', { loading: 'lazy', decoding: 'async', alt: 'Foto ' + num, src: urlThumb(f[1]) }),
        el('span', { class: 'num', text: num }),
        el('span', { class: 'marcas' }),
        S.somenteLeitura ? null : el('button', { class: 'check', 'aria-label': 'Escolher foto ' + num, 'aria-pressed': 'false' }),
      ]);
      frag.appendChild(fig);
      return fig;
    });
    grade.appendChild(frag);

    // atalho "Pasta: ..." ao lado dos filtros; acompanha a rolagem
    const sel = $('ir-pasta');
    sel.textContent = '';
    sel.hidden = !S.secoes.length;
    S.secoes.forEach((s, k) => sel.appendChild(el('option', { value: k, text: s.nome })));
    sel.onchange = () => {
      const s = S.secoes[Number(sel.value)];
      if (S.filtro !== 'todas') trocarFiltro('todas');
      const alt = document.querySelector('.topo').offsetHeight;
      // salto direto (rolar suave por centenas de fotos fica lento no celular)
      window.scrollTo(0, s.el.getBoundingClientRect().top + window.scrollY - alt - 4);
    };
    if (S.secoes.length && !S.ouvindoRolagem) {
      S.ouvindoRolagem = true;
      let pendente = false;
      window.addEventListener('scroll', () => {
        if (pendente || S.filtro !== 'todas' || $('tela-galeria').hidden) return;
        pendente = true;
        requestAnimationFrame(() => {
          pendente = false;
          const limite = document.querySelector('.topo').offsetHeight + 40;
          let atual = 0;
          S.secoes.forEach((s, k) => { if (s.el.getBoundingClientRect().top <= limite) atual = k; });
          if (sel.value !== String(atual)) sel.value = String(atual);
        });
      }, { passive: true });
    }

    $('btn-revisar').textContent = S.somenteLeitura ? 'Ver resumo' : 'Revisar e finalizar';
    trocarProduto(S.ativo, true);
  }

  function trocarProduto(pi, silencioso) {
    S.ativo = pi;
    ls.set(LS_ATIVO, String(pi));
    document.querySelectorAll('.chip').forEach((c) => {
      const on = Number(c.dataset.p) === pi;
      c.classList.toggle('ativo', on);
      c.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.documentElement.style.setProperty('--cor-ativa', CORES[pi % 4]);
    const info = (prod(pi) || {}).info || '';
    $('info-produto').textContent = info;
    $('info-produto').hidden = !info;
    $('info-produto').classList.remove('aberta');
    atualizarTudo();
    if (!silencioso && S.filtro === 'escolhidas') window.scrollTo(0, 0);
  }

  function atualizarTile(i) {
    const fig = S.tiles[i];
    const marcado = S.sel[S.ativo].has(i);
    fig.classList.toggle('sel', marcado);
    const chk = fig.querySelector('.check');
    if (chk) chk.setAttribute('aria-pressed', marcado ? 'true' : 'false');
    const marcas = fig.querySelector('.marcas');
    marcas.textContent = '';
    S.d.produtos.forEach((p) => {
      if (p.i !== S.ativo && S.sel[p.i].has(i)) marcas.appendChild(el('i', { style: 'background:' + CORES[p.i % 4], title: p.nome }));
    });
    if (S.filtro === 'escolhidas') fig.hidden = !marcado;
  }

  function atualizarContadores() {
    S.d.produtos.forEach((p) => {
      const b = document.querySelector('[data-cont="' + p.i + '"]');
      if (b) b.textContent = qtd(p.i) + '/' + p.limite;
    });
    const p = prod(S.ativo);
    const n = qtd(p.i);
    $('barra-produto').textContent = p.nome + ' · ' + n + ' de ' + p.limite;
    $('barra-progresso').style.width = Math.min(100, (n / p.limite) * 100) + '%';
    const det = $('barra-detalhe');
    const ex = extras(p);
    det.classList.toggle('extra', ex > 0);
    if (ex > 0) det.textContent = plural(ex, 'foto extra', 'fotos extras') + ' · ' + moeda(ex * p.preco);
    else if (n === p.limite) det.textContent = 'Completo ✓';
    else det.textContent = 'Ainda pode escolher ' + plural(p.limite - n, 'foto', 'fotos') +
      (p.preco > 0 ? ' · depois: ' + moeda(p.preco) + ' cada' : '');
    // nome curto do produto ("Álbum Plus 40x30 (20 páginas)" → "Álbum") para caber numa linha
    const curto = String(p.nome).split(/\s+/)[0];
    $('f-escolhidas').textContent = (S.d.produtos.length > 1 ? 'Escolhidas · ' + curto : 'Escolhidas') + ' (' + n + ')';
    // com pastas, o espaço vai para o atalho de pasta; o total aparece no título de cada pasta
    $('f-todas').textContent = (S.secoes && S.secoes.length) ? 'Todas' : 'Todas (' + S.d.fotos.length + ')';
  }

  function atualizarTudo() {
    for (let i = 0; i < S.tiles.length; i++) atualizarTile(i);
    if (S.filtro === 'todas') S.tiles.forEach((t) => { t.hidden = false; });
    atualizarContadores();
    S.visiveis = S.filtro === 'todas'
      ? S.d.fotos.map((_, i) => i)
      : Array.from(S.sel[S.ativo]).sort((a, b) => a - b);
    $('vazio').hidden = !(S.filtro === 'escolhidas' && S.visiveis.length === 0);
    atualizarSecoes();
  }

  // em "Escolhidas", só mostra o título das pastas que têm foto escolhida
  function atualizarSecoes() {
    (S.secoes || []).forEach((s) => {
      if (S.filtro === 'todas') { s.el.hidden = false; return; }
      let tem = false;
      for (let i = s.ini; i < s.fim && !tem; i++) tem = S.sel[S.ativo].has(i);
      s.el.hidden = !tem;
    });
  }

  // pequena animação de confirmação ao escolher (círculo "pula" + anel que expande)
  function animarEscolha(i, ligar) {
    const fig = S.tiles[i];
    fig.classList.remove('pop', 'solta');
    void fig.offsetWidth;
    fig.classList.add(ligar ? 'pop' : 'solta');
    const chip = document.querySelector('.chip.ativo');
    if (chip && ligar) { chip.classList.remove('pulo'); void chip.offsetWidth; chip.classList.add('pulo'); }
  }

  function trocarFiltro(f) {
    S.filtro = f;
    document.querySelectorAll('.filtro').forEach((b) => b.classList.toggle('ativo', b.dataset.filtro === f));
    atualizarTudo();
    window.scrollTo(0, 0);
  }

  /* ───────────── seleção ───────────── */

  function alternar(pi, i) {
    if (S.somenteLeitura) { toast('A escolha já foi encerrada.'); return; }
    const p = prod(pi);
    const set = S.sel[pi];
    const ligar = !set.has(i);
    if (ligar && set.size >= p.limite) {
      if (!(p.preco > 0)) {
        toast('Você já escolheu ' + plural(p.limite, 'foto', 'fotos') + ' para ' + p.nome + '. Desmarque uma para trocar.');
        if (navigator.vibrate) navigator.vibrate(40);
        return;
      }
      if (set.size === p.limite) toast('Essa passa do seu pacote: cada foto extra em ' + p.nome + ' custa ' + moeda(p.preco) + '.');
    }
    if (ligar) set.add(i); else set.delete(i);
    S.fila.push([pi, i, ligar ? 1 : 0]);
    guardarFila();
    agendarEnvio();
    atualizarTile(i);
    if (pi === S.ativo) animarEscolha(i, ligar);
    atualizarContadores();
    if (S.filtro === 'escolhidas' && !ligar) {
      S.visiveis = Array.from(S.sel[S.ativo]).sort((a, b) => a - b);
      $('vazio').hidden = S.visiveis.length > 0;
      atualizarSecoes();
    }
    if (S.lb >= 0) desenharAcoesLb();
  }

  function aplicarServidor(sel) {
    S.sel = {};
    S.d.produtos.forEach((p) => { S.sel[p.i] = new Set((sel && sel[String(p.i)]) || []); });
  }
  function aplicarFila() {
    S.fila.forEach((op) => {
      const set = S.sel[op[0]];
      if (!set) return;
      if (op[2]) set.add(op[1]); else set.delete(op[1]);
    });
  }
  function guardarFila() {
    ls.set(LS_FILA, JSON.stringify(S.fila));
  }
  function compactar(fila) {
    const m = new Map();
    fila.forEach((op) => m.set(op[0] + ':' + op[1], op));
    return Array.from(m.values());
  }

  function estadoSalvo(est) {
    const s = $('salvo');
    s.className = 'salvo st-' + est;
    s.textContent = { salvando: 'Salvando…', salvo: 'Salvo ✓', erro: 'Sem conexão — tentando de novo' }[est] || '';
  }

  function agendarEnvio(ms) {
    clearTimeout(S.timer);
    estadoSalvo('salvando');
    S.timer = setTimeout(enviar, ms == null ? 1200 : ms);
  }

  async function enviar() {
    if (S.enviando) return agendarEnvio(800);
    if (!S.fila.length) return estadoSalvo('salvo');
    S.enviando = true;
    // manda no máximo 500 operações por vez e só tira da fila as que foram enviadas
    const n = Math.min(S.fila.length, 500);
    const lote = compactar(S.fila.slice(0, n));
    try {
      let r;
      if (EH_DEMO) {
        await dormir(250);
        const dados = DEMO.dados(T);
        const sel = dados.sel || {};
        lote.forEach((op) => {
          const k = String(op[0]);
          const l = sel[k] || (sel[k] = []);
          const pos = l.indexOf(op[1]);
          if (op[2] && pos < 0) l.push(op[1]);
          if (!op[2] && pos >= 0) l.splice(pos, 1);
        });
        DEMO.salvar(T, { sel: sel });
        r = { ok: true, sel: sel, rejeitadas: [] };
      } else {
        const resp = await fetch(CFG.API_URL, {
          method: 'POST',
          body: JSON.stringify({ a: 'ops', t: T, ops: lote, por: ls.get(LS_NOME) || '' }),
        });
        r = await resp.json();
      }
      if (!r.ok) {
        if (r.finalizado || r.encerrado) {
          S.fila = []; guardarFila();
          toast(r.erro);
          setTimeout(() => location.reload(), 1800);
          return;
        }
        throw new Error(r.erro || 'falha');
      }
      S.fila.splice(0, n);
      guardarFila();
      aplicarServidor(r.sel);
      aplicarFila();
      atualizarTudo();
      if (r.rejeitadas && r.rejeitadas.length) toast('Algumas fotos passaram do limite e não foram salvas.');
      estadoSalvo(S.fila.length ? 'salvando' : 'salvo');
    } catch (e) {
      estadoSalvo('erro');
      S.enviando = false;
      return agendarEnvio(5000);
    }
    S.enviando = false;
    if (S.fila.length) agendarEnvio();
  }

  async function esperarSalvar() {
    clearTimeout(S.timer);
    for (let t = 0; t < 40 && (S.fila.length || S.enviando); t++) {
      if (!S.enviando) await enviar(); else await dormir(300);
      if (S.fila.length && $('salvo').classList.contains('st-erro')) return false;
    }
    return !S.fila.length;
  }

  /* ───────────── foto ampliada ───────────── */

  function abrirLb(i) {
    if (S.lb < 0) history.pushState({ lb: 1 }, '');
    S.lb = i;
    $('lightbox').hidden = false;
    document.body.classList.add('sem-rolagem');
    desenharLb();
  }
  function fecharLb(doHistorico) {
    if (S.lb < 0) return;
    const i = S.lb;
    S.lb = -1;
    $('lightbox').hidden = true;
    $('lb-img').removeAttribute('src');
    document.body.classList.remove('sem-rolagem');
    if (!doHistorico && history.state && history.state.lb) history.back();
    const fig = S.tiles[i];
    if (fig && !fig.hidden) fig.scrollIntoView({ block: 'nearest' });
  }
  function desenharLb() {
    const i = S.lb;
    const id = S.d.fotos[i][1];
    const img = $('lb-img');
    img.classList.remove('pronta');
    img.dataset.reserva = '0';
    img.alt = 'Foto ' + numeroFoto(i);
    img.src = urlThumb(id);
    const grande = new Image();
    grande.onload = () => { if (S.lb === i) { img.src = grande.src; img.classList.add('pronta'); } };
    grande.onerror = () => { if (!EH_DEMO && S.lb === i) { img.src = urlReserva(id, 1600); } };
    grande.src = urlGrande(id);
    const pos = S.visiveis.indexOf(i);
    $('lb-numero').textContent = 'Foto ' + numeroFoto(i) + (pos >= 0 ? '  ·  ' + (pos + 1) + ' de ' + S.visiveis.length : '');
    $('lb-ant').disabled = pos <= 0;
    $('lb-prox').disabled = pos < 0 || pos >= S.visiveis.length - 1;
    // pré-carrega a próxima
    const prox = S.visiveis[pos + 1];
    if (prox != null) { const p = new Image(); p.src = urlGrande(S.d.fotos[prox][1]); }
    desenharAcoesLb();
  }
  function desenharAcoesLb() {
    const box = $('lb-acoes');
    box.textContent = '';
    S.d.produtos.forEach((p) => {
      const on = S.sel[p.i].has(S.lb);
      const b = el('button', { class: 'lb-acao' + (on ? ' on' : ''), style: '--c:' + CORES[p.i % 4], 'aria-pressed': on ? 'true' : 'false' }, [
        el('span', { class: 'lb-acao-icone', text: on ? '✓' : '+' }),
        el('span', { text: p.nome }),
        el('small', { text: qtd(p.i) + '/' + p.limite }),
      ]);
      if (S.somenteLeitura) b.disabled = true;
      else b.onclick = () => alternar(p.i, S.lb);
      box.appendChild(b);
    });
  }
  function navegarLb(delta) {
    const pos = S.visiveis.indexOf(S.lb);
    const novo = S.visiveis[pos + delta];
    if (novo != null) { S.lb = novo; desenharLb(); }
  }

  /* ───────────── revisão e fim ───────────── */

  function blocoProduto(p, comAviso) {
    const n = qtd(p.i);
    const ex = extras(p);
    const idxs = Array.from(S.sel[p.i]).sort((a, b) => a - b);
    let situacao;
    if (ex > 0) situacao = el('p', { class: 'aviso extra', text: plural(ex, 'foto extra', 'fotos extras') + ' × ' + moeda(p.preco) + ' = ' + moeda(ex * p.preco) });
    else if (n < p.limite && comAviso) situacao = el('p', { class: 'aviso', text: 'Você ainda pode escolher mais ' + plural(p.limite - n, 'foto', 'fotos') + '.' });
    else if (n === p.limite) situacao = el('p', { class: 'aviso ok', text: 'Completo ✓' });

    const mini = el('div', { class: 'mini-grade' });
    idxs.forEach((i) => {
      const f = el('figure', null, [
        el('img', { loading: 'lazy', alt: 'Foto ' + numeroFoto(i), src: urlThumb(S.d.fotos[i][1]) }),
        el('span', { text: numeroFoto(i) }),
      ]);
      mini.appendChild(f);
    });
    return el('section', { class: 'bloco' }, [
      el('header', null, [
        el('i', { style: 'background:' + CORES[p.i % 4] }),
        el('h3', { text: p.nome }),
        el('span', { class: 'bloco-qtd', text: n + ' de ' + p.limite }),
      ]),
      situacao,
      idxs.length ? mini : el('p', { class: 'sutil', text: 'Nenhuma foto escolhida.' }),
    ]);
  }

  function caixaExtras(box) {
    const v = totalExtras();
    box.hidden = !v;
    box.textContent = '';
    if (!v) return;
    box.appendChild(el('p', null, ['Total de fotos extras: ', el('b', { text: moeda(v) })]));
    if (S.d.pix) {
      const copiar = el('button', { class: 'botao-mini', type: 'button', text: 'Copiar chave' });
      copiar.onclick = () => {
        navigator.clipboard.writeText(S.d.pix).then(() => toast('Chave Pix copiada'), () => toast(S.d.pix));
      };
      box.appendChild(el('p', { class: 'pix' }, ['Pagamento via Pix: ', el('code', { text: S.d.pix }), ' ', copiar]));
    } else {
      box.appendChild(el('p', { class: 'sutil', text: 'A InFoccus vai combinar o pagamento com você.' }));
    }
  }

  async function abrirRevisao() {
    if (S.somenteLeitura) return mostrarFim(S.d.status === 'Finalizado' ? 'final' : 'encerrado');
    const box = $('revisao-produtos');
    box.textContent = '';
    S.d.produtos.forEach((p) => box.appendChild(blocoProduto(p, true)));
    caixaExtras($('revisao-extras'));
    const vx = totalExtras();
    $('confirmo-texto').textContent = 'Confirmo minha escolha' +
      (vx ? ', incluindo as fotos extras (' + moeda(vx) + ')' : '') +
      '. Depois de finalizar, para mudar alguma foto preciso falar com a InFoccus.';
    $('campo-confirmo').checked = false;
    $('campo-nome').value = ls.get(LS_NOME) || '';
    $('finalizar-erro').textContent = '';
    mostrar('revisao');
  }

  async function finalizar(ev) {
    ev.preventDefault();
    const nome = $('campo-nome').value.trim();
    const erro = $('finalizar-erro');
    if (!nome) { erro.textContent = 'Digite seu nome.'; return; }
    if (!$('campo-confirmo').checked) { erro.textContent = 'Marque a confirmação.'; return; }
    if (!totalEscolhidas()) { erro.textContent = 'Você ainda não escolheu nenhuma foto.'; return; }
    ls.set(LS_NOME, nome);
    const btn = $('btn-finalizar');
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    erro.textContent = '';
    try {
      const salvou = await esperarSalvar();
      if (!salvou) throw new Error('Sem conexão. Suas escolhas estão guardadas neste aparelho; tente de novo em instantes.');
      let r;
      if (EH_DEMO) {
        await dormir(500);
        r = { ok: true, finalizadoEm: Date.now() };
        DEMO.salvar(T, { status: 'Finalizado', finalizadoEm: r.finalizadoEm, por: nome });
      } else {
        const resp = await fetch(CFG.API_URL, { method: 'POST', body: JSON.stringify({ a: 'finalizar', t: T, por: nome }) });
        r = await resp.json();
      }
      if (!r.ok) throw new Error(r.erro || 'Não foi possível finalizar.');
      // r.jaFinalizado: a escolha já tinha sido enviada (internet caiu na resposta, ou outra pessoa finalizou)
      if (r.sel) { aplicarServidor(r.sel); }
      S.d.status = 'Finalizado';
      S.d.finalizadoEm = r.finalizadoEm;
      S.d.por = r.jaFinalizado ? (r.por || '') : nome;
      S.somenteLeitura = true;
      ls.del(LS_FILA);
      montarGaleria();
      mostrarFim('final', true);
    } catch (e) {
      erro.textContent = e.message || 'Não foi possível finalizar. Tente de novo.';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Finalizar escolha';
    }
  }

  function mostrarFim(modo, agora) {
    const d = S.d;
    const selo = $('fim-selo');
    const resumo = $('fim-resumo');
    resumo.textContent = '';
    let msgWa;
    if (modo === 'final') {
      selo.textContent = '✓';
      selo.className = 'selo';
      $('fim-titulo').textContent = agora ? 'Escolha enviada!' : 'Sua escolha está com a gente';
      $('fim-texto').textContent = 'Finalizada em ' + dataCurta(d.finalizadoEm || Date.now()) + (d.por ? ' por ' + d.por : '') +
        '. A InFoccus já recebeu a lista automaticamente — não precisa fazer mais nada. Obrigado!';
      $('btn-whatsapp').textContent = 'Mandar mensagem para a InFoccus (opcional)';
      d.produtos.forEach((p) => resumo.appendChild(blocoProduto(p, false)));
      caixaExtras($('fim-extras'));
      const partes = d.produtos.filter((p) => qtd(p.i)).map((p) => p.nome + ': ' + plural(qtd(p.i), 'foto', 'fotos'));
      msgWa = 'Olá! Aqui é ' + (d.por || d.cliente) + '. Finalizei a escolha das fotos (' + d.cliente + ').\n' + partes.join('\n') +
        (totalExtras() ? '\nFotos extras: ' + moeda(totalExtras()) : '');
    } else {
      selo.textContent = '!';
      selo.className = 'selo selo-alerta';
      $('fim-titulo').textContent = 'O prazo para escolher terminou';
      $('fim-texto').textContent = 'O prazo era ' + dataLonga(d.prazo) + '. Fale com a InFoccus para combinar a sua escolha.';
      $('fim-extras').hidden = true;
      $('btn-whatsapp').textContent = 'Falar com a InFoccus no WhatsApp';
      msgWa = 'Olá! Aqui é ' + d.cliente + '. O prazo para escolher as fotos terminou, podemos combinar?';
    }
    const wa = $('btn-whatsapp');
    if (d.whatsapp) { wa.hidden = false; wa.href = 'https://wa.me/' + d.whatsapp + '?text=' + encodeURIComponent(msgWa); }
    else wa.hidden = true;
    mostrar('fim');
  }

  /* ───────────── eventos ───────────── */

  $('btn-comecar').onclick = () => { mostrar('galeria'); };
  $('info-produto').onclick = () => $('info-produto').classList.toggle('aberta');
  $('btn-voltar-inicio').onclick = () => { montarInicio(); mostrar('inicio'); };
  $('btn-revisar').onclick = abrirRevisao;
  $('btn-voltar-galeria').onclick = () => mostrar('galeria');
  $('form-finalizar').addEventListener('submit', finalizar);
  $('btn-ver-fotos').onclick = () => {
    trocarFiltro(S.d.status === 'Finalizado' && totalEscolhidas() ? 'escolhidas' : 'todas');
    mostrar('galeria');
  };
  document.querySelectorAll('.filtro').forEach((b) => { b.onclick = () => trocarFiltro(b.dataset.filtro); });

  $('grade').addEventListener('click', (ev) => {
    const fig = ev.target.closest('.foto');
    if (!fig) return;
    const i = Number(fig.dataset.i);
    if (ev.target.closest('.check')) alternar(S.ativo, i);
    else abrirLb(i);
  });
  // se a miniatura do Drive falhar, tenta o endereço reserva uma vez
  $('grade').addEventListener('error', (ev) => {
    const img = ev.target;
    if (img.tagName !== 'IMG' || EH_DEMO || img.dataset.reserva) return;
    img.dataset.reserva = '1';
    const i = Number(img.closest('.foto').dataset.i);
    img.src = urlReserva(S.d.fotos[i][1], 480);
  }, true);

  $('lb-fechar').onclick = () => fecharLb();
  $('lb-ant').onclick = () => navegarLb(-1);
  $('lb-prox').onclick = () => navegarLb(1);
  window.addEventListener('popstate', () => fecharLb(true));
  document.addEventListener('keydown', (ev) => {
    if (S.lb < 0) return;
    if (ev.key === 'Escape') fecharLb();
    else if (ev.key === 'ArrowLeft') navegarLb(-1);
    else if (ev.key === 'ArrowRight') navegarLb(1);
  });
  (function deslizar() {
    const palco = $('lb-palco');
    let x0 = null, y0 = null;
    palco.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    palco.addEventListener('touchend', (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) navegarLb(dx < 0 ? 1 : -1);
      else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.5) fecharLb();
    }, { passive: true });
  })();

  window.addEventListener('beforeunload', (ev) => {
    if (S.fila.length) { ev.preventDefault(); ev.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && S.fila.length && !S.enviando) enviar();
  });

  iniciar();
})();
