(function () {
  'use strict';

  const CFG = window.SELECAO_CONFIG || {};
  const B = window.Baixador;
  const $ = (id) => document.getElementById(id);
  const T = (new URLSearchParams(location.search).get('e') || '').trim();
  const TZ = 'America/Sao_Paulo';
  const DIA = 86400000;
  const LS_BAIXADAS = 'ent_baixadas_' + T;

  const S = { d: null, fotos: [], sel: new Set(), baixadas: new Set(), tiles: [], lb: -1, baixando: null, fundoTimer: null };

  /* ───────────── utilidades ───────────── */

  function el(tag, attrs, filhos) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    (filhos || []).forEach((f) => f && e.appendChild(f));
    return e;
  }
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sem armazenamento */ } },
  };
  const conta = (n) => n.toLocaleString('pt-BR') + (n === 1 ? ' foto' : ' fotos');
  function tamanho(b) {
    if (b >= 1e9) return (b / 1e9).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' GB';
    return Math.max(1, Math.round(b / 1e6)) + ' MB';
  }
  const soma = (fotos) => fotos.reduce((n, f) => n + f.bytes, 0);
  const urlFoto = (id, w) => 'https://lh3.googleusercontent.com/d/' + id + '=w' + w;
  const urlReserva = (id, w) => 'https://drive.google.com/thumbnail?id=' + id + '&sz=w' + w;
  // número que o cliente vê: a ordem na galeria, a partir do 1 (o arquivo baixado mantém o nome original)
  const numero = (f) => String(f.i + 1);
  const semExt = (n) => n.replace(/\.[^.]+$/, '');

  function dataLonga(ms) { return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: TZ }).format(ms); }
  function dataCurta(ms) { return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: TZ }).format(ms); }
  function chaveDia(ms) {
    const p = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: TZ }).format(ms).split('-');
    return Date.UTC(+p[0], +p[1] - 1, +p[2]);
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('visivel');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('visivel'), 4000);
  }
  function mostrar(tela) {
    ['carregando', 'inicio', 'galeria'].forEach((n) => { $('tela-' + n).hidden = n !== tela; });
    window.scrollTo(0, 0);
  }
  function linkWhats(texto) {
    const n = String((S.d && S.d.whatsapp) || CFG.WHATSAPP || '').replace(/\D/g, '');
    return n ? 'https://wa.me/' + n + '?text=' + encodeURIComponent(texto) : '';
  }
  function avisoTela(titulo, texto, op) {
    mostrar('carregando');
    $('aviso-titulo').hidden = !titulo;
    $('aviso-titulo').textContent = titulo || '';
    $('aviso-texto').textContent = texto;
    const box = $('aviso-botoes');
    box.textContent = '';
    if (op.tentar) {
      const b = el('button', { class: 'botao botao-linha', text: 'Tentar de novo' });
      b.onclick = () => location.reload();
      box.appendChild(b);
    }
    const wa = linkWhats(op.whats);
    if (wa) box.appendChild(el('a', { class: 'botao', target: '_blank', rel: 'noopener', href: wa, text: 'Falar com a InFoccus' }));
  }

  /* ───────────── início ───────────── */

  async function iniciar() {
    const naoAbri = 'Olá! Não consegui abrir o link das minhas fotos: ' + location.href;
    if (!T) return avisoTela('Link incompleto', 'Confira o link que a InFoccus enviou para você.', { whats: naoAbri });
    let d;
    try { d = await (await fetch(CFG.API_URL + '?a=e&t=' + encodeURIComponent(T))).json(); } catch (e) {
      return avisoTela('Não consegui abrir', 'Confira sua internet e tente de novo.', { tentar: true, whats: naoAbri });
    }
    if (!d || !d.ok) return avisoTela('Não consegui abrir', (d && d.erro) || 'Entrega não encontrada.', { tentar: true, whats: naoAbri });
    S.d = d;
    document.title = 'Fotos · ' + d.cliente;
    if (d.vencida) {
      return avisoTela('O prazo deste link terminou', 'As fotos ficaram disponíveis até ' + dataLonga(d.validade) + '. Se ainda precisa baixar, fale com a gente.',
        { whats: 'Olá! O link das fotos (' + d.cliente + ') venceu. Pode liberar de novo?' });
    }
    if (!d.fotos || !d.fotos.length) return avisoTela('Quase pronto', 'Essa entrega ainda não tem fotos.', { tentar: true, whats: naoAbri });

    const secoes = d.secoes && d.secoes.length ? d.secoes : [{ n: 'Fotos', i: 0, p: '' }];
    let s = 0;
    S.fotos = d.fotos.map((f, i) => {
      while (secoes[s + 1] && secoes[s + 1].i <= i) s++;
      return { i, nome: f[0], id: f[1], bytes: f[2], pasta: secoes[s].p || '' };
    });
    S.secoes = secoes.map((x, k) => ({ nome: x.n, fotos: S.fotos.slice(x.i, secoes[k + 1] ? secoes[k + 1].i : undefined) }));
    const ids = new Set(S.fotos.map((f) => f.id));
    try { JSON.parse(ls.get(LS_BAIXADAS) || '[]').forEach((id) => ids.has(id) && S.baixadas.add(id)); } catch (e) { /* recomeça */ }

    montarCapa();
    montarGaleria();
    mostrar('inicio');
    if (/Instagram|FBAN|FBAV/.test(navigator.userAgent)) toast('Para baixar, abra este link no navegador (menu ⋯ → Abrir no navegador).');
  }

  function montarCapa() {
    const d = S.d;
    const dias = Math.round((chaveDia(d.validade) - chaveDia(Date.now())) / DIA);
    const falta = dias <= 0 ? 'Hoje é o último dia' : dias === 1 ? 'Amanhã é o último dia' : 'faltam ' + dias + ' dias';
    $('validade-data').textContent = dataLonga(d.validade);
    $('validade-faltam').textContent = falta;
    $('validade-bloco').classList.toggle('urgente', dias <= 5);
    $('pilula').textContent = dias <= 0 ? 'só até hoje' : dias === 1 ? 'até amanhã' : 'até ' + dataCurta(d.validade);
    $('pilula').classList.toggle('urgente', dias <= 5);
    $('capa-trabalho').textContent = d.trabalho;
    $('capa-nome').textContent = d.cliente;
    $('capa-conta').textContent = conta(S.fotos.length) + ' em alta resolução · ' + tamanho(soma(S.fotos));
    girarCapa();
  }
  function girarCapa() {
    const camadas = [$('fundo-1'), $('fundo-2')];
    const parado = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let vez = 0, ultima = -1;
    const trocar = (primeira) => {
      if (primeira !== true && ($('tela-inicio').hidden || document.hidden)) return;
      let i = 0;
      if (S.fotos.length > 1) do { i = Math.floor(Math.random() * S.fotos.length); } while (i === ultima);
      ultima = i;
      const img = new Image();
      img.onload = () => {
        const nova = camadas[vez], velha = camadas[1 - vez];
        nova.style.backgroundImage = 'url("' + img.src + '")';
        nova.classList.remove('pronto');
        void nova.offsetWidth;
        nova.classList.add('pronto');
        velha.classList.remove('pronto');
        vez = 1 - vez;
      };
      img.src = urlFoto(S.fotos[i].id, 1600);
    };
    trocar(true);
    clearInterval(S.fundoTimer);
    if (!parado && S.fotos.length > 1) S.fundoTimer = setInterval(trocar, 6500);
  }

  /* ───────────── galeria ───────────── */

  function montarGaleria() {
    const grade = $('grade'), ir = $('ir-pasta');
    const pedaco = document.createDocumentFragment();
    S.secoes.forEach((s, k) => {
      const escolher = el('button', { class: 'botao-mini', text: 'Escolher todas', 'data-secao': k });
      s.botao = escolher;
      s.titulo = el('h2', { class: 'secao' }, [el('span', { text: s.nome }), el('small', { text: conta(s.fotos.length) }), escolher]);
      pedaco.appendChild(s.titulo);
      s.fotos.forEach((f) => {
        const fig = el('figure', { class: 'foto', 'data-i': f.i }, [
          el('img', { src: urlFoto(f.id, 480), loading: 'lazy', decoding: 'async', alt: 'Foto ' + numero(f), referrerpolicy: 'no-referrer' }),
          el('span', { class: 'num', text: numero(f) }),
          el('button', { class: 'check', 'aria-label': 'Escolher a foto ' + numero(f), 'aria-pressed': 'false' }),
        ]);
        S.tiles[f.i] = fig;
        pedaco.appendChild(fig);
      });
      ir.appendChild(el('option', { value: k, text: s.nome }));
    });
    grade.appendChild(pedaco);
    ligarZoom();
    ir.hidden = S.secoes.length < 2;
    marcarBaixadas();
    atualizar();
  }
  // cada foto cresce até o tamanho normal sempre que entra na tela, descendo ou subindo
  function ligarZoom() {
    if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const esperando = new WeakMap(); // foto → timer de quem entrou na tela antes de a imagem chegar
    const surgir = (fig, atraso) => {
      if (!fig.classList.contains('espera')) return;
      fig.style.animationDelay = atraso + 'ms';
      fig.classList.replace('espera', 'surge');
    };
    const entrar = (fig, atraso) => {
      const img = fig.querySelector('img');
      if (img.complete) return surgir(fig, atraso);
      // espera a foto chegar para o zoom não acontecer num quadrado vazio; internet lenta não segura além de 1,5 s
      const vai = () => { if (esperando.has(fig)) { sair(fig); surgir(fig, 0); } };
      esperando.set(fig, setTimeout(vai, 1500));
      img.addEventListener('load', vai, { once: true });
    };
    const sair = (fig) => {
      clearTimeout(esperando.get(fig));
      esperando.delete(fig);
      fig.classList.remove('surge');
      fig.classList.add('espera');
    };
    // entra com 20% à mostra e só sai quando some por completo: a folga evita piscar na beirada,
    // porque o próprio zoom muda o tamanho da foto
    const vigia = new IntersectionObserver((lista) => {
      const entram = [];
      lista.forEach((x) => {
        if (!x.isIntersecting) sair(x.target);
        else if (x.intersectionRatio >= 0.2 && x.target.classList.contains('espera') && !esperando.has(x.target)) entram.push(x);
      });
      if (!entram.length) return;
      // subindo, a fileira de baixo aparece primeiro
      const subindo = entram[0].boundingClientRect.top < innerHeight / 3 && scrollY < ultimaRolagem;
      entram.sort((a, b) => (a.boundingClientRect.top - b.boundingClientRect.top) * (subindo ? -1 : 1) || a.boundingClientRect.left - b.boundingClientRect.left);
      entram.forEach((x, k) => entrar(x.target, Math.min(k * 60, 420)));
    }, { rootMargin: '-60px 0px -60px 0px', threshold: [0, 0.2] }); // desconta o topo e a barra de baixo
    let ultimaRolagem = 0, agora = 0;
    addEventListener('scroll', () => { ultimaRolagem = agora; agora = scrollY; }, { passive: true });
    $('grade').addEventListener('animationend', (ev) => {
      if (ev.animationName === 'surge') ev.target.classList.remove('surge');
    });
    S.tiles.forEach((fig) => { fig.classList.add('espera'); vigia.observe(fig); });
  }
  function marcarBaixadas() { S.fotos.forEach((f) => S.tiles[f.i].classList.toggle('baixada', S.baixadas.has(f.id))); }

  function escolher(i, on) {
    if (on) S.sel.add(i); else S.sel.delete(i);
    const fig = S.tiles[i];
    fig.classList.toggle('sel', on);
    fig.querySelector('.check').setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function alternar(i) {
    const on = !S.sel.has(i);
    escolher(i, on);
    const fig = S.tiles[i];
    fig.classList.remove('pop', 'solta');
    void fig.offsetWidth;
    fig.classList.add(on ? 'pop' : 'solta');
    atualizar();
  }
  const escolhidas = () => S.fotos.filter((f) => S.sel.has(f.i));

  function atualizar() {
    const sel = escolhidas(), n = sel.length;
    S.secoes.forEach((s) => { s.botao.textContent = s.fotos.every((f) => S.sel.has(f.i)) ? 'Desmarcar' : 'Escolher todas'; });
    if (S.baixando) return; // a barra está mostrando o andamento
    $('barra-progresso').hidden = true;
    $('btn-limpar').hidden = !n;
    $('barra-titulo').textContent = n ? conta(n) + (n === 1 ? ' escolhida' : ' escolhidas') : conta(S.fotos.length);
    $('barra-detalhe').textContent = tamanho(soma(n ? sel : S.fotos)) + (n ? '' : ' em alta resolução');
    $('btn-baixar').textContent = n ? 'Baixar' : 'Baixar todas';
  }

  /* ───────────── foto ampliada ───────────── */

  function abrirLb(i) {
    S.lb = i;
    $('lightbox').hidden = false;
    document.body.classList.add('sem-rolagem');
    history.pushState({ lb: 1 }, '');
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
    S.tiles[i].scrollIntoView({ block: 'nearest' });
  }
  function desenharLb() {
    const f = S.fotos[S.lb], img = $('lb-img');
    img.classList.remove('pronta');
    img.alt = 'Foto ' + numero(f);
    img.src = urlFoto(f.id, 480);
    const grande = new Image();
    grande.onload = () => { if (S.lb === f.i) { img.src = grande.src; img.classList.add('pronta'); } };
    grande.onerror = () => { if (S.lb === f.i) { img.src = urlReserva(f.id, 1600); img.classList.add('pronta'); } };
    grande.src = urlFoto(f.id, 2048);
    if (S.fotos[f.i + 1]) new Image().src = urlFoto(S.fotos[f.i + 1].id, 2048);
    $('lb-numero').textContent = 'Foto ' + numero(f) + '  ·  ' + semExt(f.nome);
    $('lb-ant').disabled = f.i <= 0;
    $('lb-prox').disabled = f.i >= S.fotos.length - 1;
    const on = S.sel.has(f.i), b = $('lb-escolher');
    b.textContent = on ? '✓ Escolhida' : 'Escolher';
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    $('lb-baixar').textContent = 'Baixar esta (' + tamanho(f.bytes) + ')';
  }
  function navegarLb(delta) {
    if (S.fotos[S.lb + delta]) { S.lb += delta; desenharLb(); }
  }

  /* ───────────── download ───────────── */

  function botoes(lista) {
    const box = $('painel-botoes');
    box.textContent = '';
    lista.forEach((x) => {
      const b = x.href
        ? el('a', { class: 'botao ' + (x.classe || ''), href: x.href, target: '_blank', rel: 'noopener', text: x.texto })
        : el('button', { class: 'botao ' + (x.classe || ''), text: x.texto });
      if (x.acao) b.onclick = x.acao;
      box.appendChild(b);
    });
  }
  function painel(op) {
    $('painel').hidden = false;
    document.body.classList.add('sem-rolagem');
    $('painel-titulo').textContent = op.titulo;
    $('painel-texto').textContent = op.texto || '';
    $('painel-dica').textContent = op.dica || '';
    $('painel-andamento').hidden = !op.andamento;
    $('painel-partes').hidden = !op.partes;
    botoes(op.botoes || []);
  }
  function fecharPainel() {
    $('painel').hidden = true;
    if (S.lb < 0) document.body.classList.remove('sem-rolagem');
  }

  async function pedirDownload(fotos) {
    if (S.baixando) { abrirAndamento(); return; }
    const todas = fotos.length === S.fotos.length;
    const faltam = todas ? fotos.filter((f) => !S.baixadas.has(f.id)) : fotos;
    const plano = await B.planejar(fotos);
    if (fotos.length === 1) return executar(plano);

    const n = plano.partes.length;
    const bs = [];
    let texto = conta(fotos.length) + ' em alta resolução, ' + tamanho(plano.bytes) + '.';
    let dica = '';
    const comoCheias = { classe: '', texto: todas ? 'Baixar todas' : 'Baixar ' + conta(fotos.length), acao: () => executar(plano) };
    if (plano.modo === 'zip' || plano.modo === 'zip-mem') {
      texto += '\n\n' + (n > 1
        ? 'Elas vêm em ' + n + ' arquivos ZIP, um depois do outro, com as pastas organizadas.'
        : 'Elas vêm em um arquivo ZIP' + (S.secoes.length > 1 ? ', com as pastas organizadas.' : '.'));
      dica = (n > 1 ? 'Se o navegador perguntar, permita baixar vários arquivos. ' : '') +
        'Deixe esta página aberta até terminar' + (plano.bytes > 2e9 ? ' e confira se o computador tem ' + tamanho(plano.bytes * 1.05) + ' livres.' : '.');
      if (plano.modo === 'zip-mem' && plano.bytes > 1e9) dica += ' Para muitas fotos, o Google Chrome funciona melhor que este navegador.';
    } else if (plano.modo === 'fotos') {
      texto += '\n\nNo iPhone elas são salvas em grupos de até 5: a cada grupo, toque em "Salvar no iPhone" e depois em "Salvar imagens".';
    } else {
      texto += '\n\nCada foto é salva separada no seu celular.';
      dica = 'Se o navegador perguntar, permita baixar vários arquivos. Deixe a tela ligada até terminar.';
    }
    if (B.CELULAR && plano.bytes > 1.5e9) {
      texto = conta(fotos.length) + ' em alta resolução ocupam ' + tamanho(plano.bytes) + ', muito para um celular.\n\nPara baixar todas, abra este mesmo link em um computador. No celular, escolha só as suas preferidas.';
      dica = 'Seu link: ' + location.href;
      bs.push({ texto: 'Escolher as preferidas', acao: () => { fecharPainel(); if ($('tela-galeria').hidden) mostrar('galeria'); } });
      comoCheias.classe = 'botao-linha';
      comoCheias.texto = 'Baixar todas mesmo assim';
    }
    if (todas && faltam.length && faltam.length < fotos.length) {
      bs.push({ texto: 'Baixar só as ' + faltam.length.toLocaleString('pt-BR') + ' que faltam (' + tamanho(soma(faltam)) + ')', acao: async () => executar(await B.planejar(faltam)) });
      comoCheias.classe = 'botao-linha';
    }
    bs.push(comoCheias);
    painel({ titulo: todas ? 'Baixar todas as fotos' : 'Baixar as escolhidas', texto, dica, botoes: bs });
  }

  function nomeZip(plano, k) {
    const base = [S.d.cliente, S.d.trabalho, 'InFoccus'].filter(Boolean).join(' - ');
    const n = plano.partes.length;
    const qual = plano.fotos.length === S.fotos.length ? '' : ' (' + conta(plano.fotos.length) + ')';
    return B.limpo(base + qual + (n > 1 ? ' - parte ' + (k + 1) + ' de ' + n : '')) + '.zip';
  }

  async function executar(plano) {
    const d = S.baixando = {
      plano, corta: new AbortController(), feitos: 0, prontas: 0, parte: 0, estado: plano.partes.map(() => 'espera'),
      amostras: [], tocar: null, unica: plano.fotos.length === 1,
    };
    if (d.unica) toast('Baixando a foto…');
    else abrirAndamento();
    const relogio = setInterval(() => desenharAndamento(d), 500);
    let trava = null;
    const acordado = async () => { try { if (!document.hidden) trava = await navigator.wakeLock.request('screen'); } catch (e) { /* sem suporte */ } };
    acordado();
    document.addEventListener('visibilitychange', acordado);

    let erro = null;
    for (let k = 0; k < plano.partes.length && !d.corta.signal.aborted; k++) {
      d.parte = k;
      d.estado[k] = 'baixando';
      const antes = d.feitos, prontasAntes = d.prontas;
      try {
        await B.baixarParte(plano, k, {
          nome: nomeZip(plano, k),
          sinal: d.corta.signal,
          aoAndar: (b) => { d.feitos += b; },
          aoTerminarFoto: (f) => { d.prontas++; S.baixadas.add(f.id); },
          pedirToque: (arquivos) => pedirToque(d, arquivos),
        });
        d.estado[k] = 'feita';
        ls.set(LS_BAIXADAS, JSON.stringify([...S.baixadas]));
      } catch (e) {
        if (e.name === 'AbortError') {
          d.estado[k] = 'falhou';
          if (!d.corta.signal.aborted) d.corta.abort(); // cancelado pelo próprio navegador
          break;
        }
        console.error(e);
        d.estado[k] = 'falhou';
        erro = e;
        // a foto que não veio não pode derrubar o resto: segue para a próxima parte
        d.feitos = antes + soma(plano.partes[k]);
        if (plano.modo !== 'arquivos') d.prontas = prontasAntes;
      }
    }
    clearInterval(relogio);
    document.removeEventListener('visibilitychange', acordado);
    try { if (trava) trava.release(); } catch (e) { /* já solta */ }
    ls.set(LS_BAIXADAS, JSON.stringify([...S.baixadas]));
    S.baixando = null;
    marcarBaixadas();
    atualizar();
    terminar(d, erro);
  }

  function terminar(d, erro) {
    if (d.prontas) fetch(CFG.API_URL, { method: 'POST', body: JSON.stringify({ a: 'baixou', t: T, n: d.prontas }) }).catch(() => {});
    const faltou = d.plano.fotos.filter((f) => !S.baixadas.has(f.id));
    if (d.corta.signal.aborted) { fecharPainel(); toast('Download cancelado.'); return; }
    if (erro) {
      painel({
        titulo: 'Faltou uma parte',
        texto: 'Baixei ' + conta(d.prontas) + ' de ' + d.plano.fotos.length.toLocaleString('pt-BR') + '. ' + (erro.foto ? 'Não consegui baixar a foto ' + numero(erro.foto) + '. ' : '') +
          'Pode ser a internet ou um limite temporário do Google. Tente de novo daqui a pouco: só vem o que faltou.',
        partes: d.plano.partes.length > 1,
        botoes: [
          { texto: 'Tentar de novo', acao: async () => executar(await B.planejar(faltou.length ? faltou : d.plano.fotos)) },
          { texto: 'Falar com a InFoccus', classe: 'botao-linha', href: linkWhats('Olá! Não consegui baixar algumas fotos: ' + location.href) },
        ],
      });
      return;
    }
    if (d.unica) { fecharPainel(); toast(d.plano.modo === 'fotos' ? 'Foto pronta.' : 'Foto salva nos seus downloads.'); return; }
    S.sel.forEach((i) => escolher(i, false));
    atualizar();
    const zip = d.plano.modo.startsWith('zip');
    painel({
      titulo: 'Pronto!',
      texto: conta(d.prontas) + (d.prontas === 1 ? ' baixada.' : ' baixadas.') + (zip
        ? ' Procure na pasta Downloads. Para abrir, clique com o botão direito no arquivo ZIP e escolha "Extrair tudo" (no Mac, dois cliques).'
        : d.plano.modo === 'arquivos' ? ' Elas estão na pasta Downloads, que também aparece na galeria do celular.' : ''),
      dica: 'Guarde uma segunda cópia em um HD ou na nuvem.',
      botoes: [{ texto: 'Fechar', acao: fecharPainel }],
    });
  }

  function pedirToque(d, arquivos) {
    return new Promise((ok, falha) => {
      const desistir = () => falha(new DOMException('cancelado', 'AbortError'));
      d.corta.signal.addEventListener('abort', desistir);
      d.tocar = async () => {
        try { await navigator.share({ files: arquivos }); } catch (e) {
          toast('Toque de novo para salvar.');
          return;
        }
        d.tocar = null;
        d.corta.signal.removeEventListener('abort', desistir);
        if (S.baixando === d) abrirAndamento();
        ok();
      };
      d.tocarN = arquivos.length;
      abrirAndamento();
    });
  }

  function abrirAndamento() {
    const d = S.baixando;
    if (!d) return;
    const bs = [];
    if (d.tocar) bs.push({ texto: 'Salvar no iPhone (' + conta(d.tocarN) + ')', acao: () => d.tocar() });
    else if (!d.unica) bs.push({ texto: 'Continuar vendo as fotos', acao: () => { fecharPainel(); if ($('tela-galeria').hidden) mostrar('galeria'); } });
    bs.push({ texto: 'Cancelar', classe: 'botao-linha', acao: () => d.corta.abort() });
    const zip = d.plano.modo.startsWith('zip');
    painel({
      titulo: d.tocar ? 'Pronto para salvar' : 'Baixando…',
      andamento: true, partes: zip && d.plano.partes.length > 1,
      dica: d.tocar ? 'Na tela que abrir, escolha "Salvar imagem".' : 'Não feche esta página até terminar.',
      botoes: bs,
    });
    desenharAndamento(d);
  }

  function tempo(s) {
    if (s < 60) return 'menos de 1 minuto';
    const m = Math.round(s / 60);
    if (m < 60) return 'cerca de ' + m + (m === 1 ? ' minuto' : ' minutos');
    const h = Math.floor(m / 60);
    return 'cerca de ' + h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }
  function desenharAndamento(d) {
    const total = d.plano.bytes, pct = Math.min(100, d.feitos / total * 100);
    // velocidade média dos últimos 20 segundos
    const agora = performance.now();
    d.amostras.push([agora, d.feitos]);
    while (agora - d.amostras[0][0] > 20000) d.amostras.shift();
    const [t0, b0] = d.amostras[0];
    const vel = agora - t0 > 3000 ? (d.feitos - b0) / ((agora - t0) / 1000) : 0;
    const resta = d.tocar ? '' : vel > 0 ? 'faltam ' + tempo((total - d.feitos) / vel) : navigator.onLine ? '' : 'sem internet, esperando voltar';
    const feito = tamanho(Math.max(0, d.feitos)) + ' de ' + tamanho(total);
    $('painel-barra').style.width = pct + '%';
    $('painel-numeros').textContent = feito + (resta ? '\n' + resta.charAt(0).toUpperCase() + resta.slice(1) : '');
    $('barra-progresso').hidden = false;
    $('barra-progresso').firstElementChild.style.width = pct + '%';
    $('barra-titulo').textContent = d.tocar ? 'Pronto para salvar' : 'Baixando ' + conta(d.plano.fotos.length);
    $('barra-detalhe').textContent = feito;
    $('btn-limpar').hidden = true;
    $('btn-baixar').textContent = d.tocar ? 'Salvar' : 'Ver download';
    const ol = $('painel-partes');
    if (!ol.hidden) {
      const nomes = { espera: 'na fila', baixando: 'baixando', feita: 'pronta ✓', falhou: 'não veio' };
      const novo = d.estado.join();
      if (ol.dataset.estado !== novo || ol.children.length !== d.estado.length) {
        ol.dataset.estado = novo;
        ol.textContent = '';
        d.estado.forEach((e, k) => ol.appendChild(el('li', null, [
          el('span', { text: 'Parte ' + (k + 1) + ' · ' + conta(d.plano.partes[k].length) + ' · ' + tamanho(soma(d.plano.partes[k])) }),
          el('span', { class: e, text: nomes[e] }),
        ])));
      }
    }
  }

  /* ───────────── eventos ───────────── */

  $('btn-ver').onclick = () => mostrar('galeria');
  $('btn-inicio').onclick = () => mostrar('inicio');
  $('btn-capa-todas').onclick = () => pedirDownload(S.fotos);
  $('btn-baixar').onclick = () => (S.baixando ? abrirAndamento() : pedirDownload(S.sel.size ? escolhidas() : S.fotos));
  $('btn-limpar').onclick = () => { [...S.sel].forEach((i) => escolher(i, false)); atualizar(); };
  $('painel-fechar').onclick = fecharPainel;
  $('painel').addEventListener('click', (ev) => { if (ev.target === $('painel')) fecharPainel(); });
  $('ir-pasta').onchange = (ev) => {
    const y = S.secoes[Number(ev.target.value)].titulo.getBoundingClientRect().top + scrollY - document.querySelector('.topo').offsetHeight - 6;
    window.scrollTo({ top: y, behavior: 'smooth' });
  };
  $('grade').addEventListener('click', (ev) => {
    const mini = ev.target.closest('[data-secao]');
    if (mini) {
      const s = S.secoes[Number(mini.dataset.secao)];
      const on = !s.fotos.every((f) => S.sel.has(f.i));
      s.fotos.forEach((f) => escolher(f.i, on));
      return atualizar();
    }
    const fig = ev.target.closest('.foto');
    if (!fig) return;
    const i = Number(fig.dataset.i);
    if (ev.target.closest('.check')) alternar(i); else abrirLb(i);
  });
  $('grade').addEventListener('error', (ev) => {
    const img = ev.target;
    if (img.tagName !== 'IMG' || img.dataset.reserva) return;
    img.dataset.reserva = '1';
    img.src = urlReserva(S.fotos[Number(img.closest('.foto').dataset.i)].id, 480);
  }, true);

  $('lb-fechar').onclick = () => fecharLb();
  $('lb-ant').onclick = () => navegarLb(-1);
  $('lb-prox').onclick = () => navegarLb(1);
  $('lb-escolher').onclick = () => { alternar(S.lb); desenharLb(); };
  $('lb-baixar').onclick = () => {
    if (S.baixando) return toast('Espere o download atual terminar.');
    pedirDownload([S.fotos[S.lb]]);
  };
  window.addEventListener('popstate', () => fecharLb(true));
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { if (!$('painel').hidden) fecharPainel(); else fecharLb(); return; }
    if (S.lb < 0 || !$('painel').hidden) return;
    if (ev.key === 'ArrowLeft') navegarLb(-1);
    else if (ev.key === 'ArrowRight') navegarLb(1);
  });
  (function deslizar() {
    const palco = $('lb-palco');
    let x0 = null, y0 = null;
    palco.addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; y0 = e.touches[0].clientY; }, { passive: true });
    palco.addEventListener('touchend', (e) => {
      if (x0 == null || (window.visualViewport && visualViewport.scale > 1.05)) return; // com zoom, o dedo só arrasta
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) navegarLb(dx < 0 ? 1 : -1);
      else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.5) fecharLb();
    }, { passive: true });
  })();
  window.addEventListener('beforeunload', (ev) => { if (S.baixando) { ev.preventDefault(); ev.returnValue = ''; } });

  // o GitHub manda o navegador guardar a página por 10 minutos: confere se saiu versão nova e recarrega sozinha
  const versaoDe = (html) => (html.match(/entrega\.js\?v=(\d+)/) || [])[1];
  const minhaVersao = versaoDe([...document.scripts].map((x) => x.src).join(' '));
  async function conferirVersao() {
    try {
      const nova = versaoDe(await (await fetch(location.href, { cache: 'reload' })).text());
      // só para frente, uma vez por versão, e nunca no meio de um download ou de uma escolha
      if (!(Number(nova) > Number(minhaVersao)) || S.baixando || S.sel.size || sessionStorage.getItem('entrega-versao') === nova) return;
      sessionStorage.setItem('entrega-versao', nova);
      location.reload();
    } catch (e) { /* sem internet ou navegação privada: fica como está */ }
  }
  conferirVersao();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) conferirVersao(); });

  iniciar();
})();
