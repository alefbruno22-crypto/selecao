// Entrega InFoccus — motor de download.
// Busca os originais no Google Drive, confere o tamanho de cada um e entrega como:
//   'zip'      → ZIP em partes, gravado direto no disco (computador: Chrome, Edge, Firefox)
//   'zip-mem'  → ZIP em partes menores, montado na memória (Safari e navegação privada)
//   'arquivos' → uma foto por vez, na pasta de downloads/galeria (Android e foto avulsa)
//   'fotos'    → tela de compartilhar do iPhone ("Salvar imagem"), em grupos pequenos
(function () {
  'use strict';

  const CFG = window.SELECAO_CONFIG || {};
  const MB = 1e6;
  const ua = navigator.userAgent;
  const IOS = /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const ANDROID = /Android/i.test(ua);
  const SAFARI = IOS || (/Safari\//.test(ua) && !/Chrom(e|ium)\/|Edg|Android/.test(ua));
  const tipo = (n) => ({ png: 'image/png', webp: 'image/webp', heic: 'image/heic' })[n.split('.').pop().toLowerCase()] || 'image/jpeg';
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ───────────── CRC32 (conferência que o ZIP exige) ───────────── */

  const TAB = (() => {
    const t = [0, 1, 2, 3].map(() => new Uint32Array(256));
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[0][n] = c >>> 0;
    }
    for (let n = 0; n < 256; n++) for (let k = 1; k < 4; k++) t[k][n] = (t[k - 1][n] >>> 8) ^ t[0][t[k - 1][n] & 255];
    return t;
  })();
  function crcMais(c, b) {
    const t0 = TAB[0], t1 = TAB[1], t2 = TAB[2], t3 = TAB[3];
    let i = 0;
    for (const fim = b.length - 3; i < fim; i += 4) {
      c ^= b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
      c = t3[c & 255] ^ t2[(c >>> 8) & 255] ^ t1[(c >>> 16) & 255] ^ t0[c >>> 24];
    }
    for (; i < b.length; i++) c = t0[(c ^ b[i]) & 255] ^ (c >>> 8);
    return c;
  }

  /* ───────────── buscar uma foto original ───────────── */

  // dois caminhos do próprio Google para o mesmo arquivo: se um recusar, tenta o outro
  const enderecos = (id) => [
    'https://lh3.googleusercontent.com/d/' + id + '=d',
    'https://drive.usercontent.google.com/download?id=' + id + '&export=download&confirm=t',
  ];
  const ESPERAS = [800, 2000, 5000, 12000, 25000];

  async function buscar(foto, sinal, aoAndar) {
    let ultimo;
    for (let t = 0; t <= ESPERAS.length; t++) {
      if (sinal.aborted) throw new DOMException('cancelado', 'AbortError');
      // sem internet: espera voltar em vez de gastar as tentativas
      while (!navigator.onLine && !sinal.aborted) await dormir(1000);
      let lidos = 0;
      const corta = new AbortController();
      const parar = () => corta.abort();
      sinal.addEventListener('abort', parar);
      let relogio = setTimeout(parar, 45000);
      try {
        const r = await fetch(enderecos(foto.id)[t % 2], { signal: corta.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
        if (!r.ok || /text\/html/.test(r.headers.get('content-type') || '')) throw new Error('http ' + r.status);
        const dados = new Uint8Array(foto.bytes);
        const leitor = r.body.getReader();
        let crc = -1;
        for (;;) {
          const { done, value } = await leitor.read();
          if (done) break;
          clearTimeout(relogio); relogio = setTimeout(parar, 45000); // 45 s sem chegar nada = travou
          if (lidos + value.length > foto.bytes) throw new Error('tamanho');
          dados.set(value, lidos);
          crc = crcMais(crc, value);
          lidos += value.length;
          aoAndar(value.length);
        }
        if (lidos !== foto.bytes) throw new Error('tamanho');
        return { foto, dados, crc: (crc ^ -1) >>> 0 };
      } catch (e) {
        ultimo = e;
        aoAndar(-lidos);
        if (sinal.aborted) throw new DOMException('cancelado', 'AbortError');
        if (t < ESPERAS.length) await dormir(ESPERAS[t]);
      } finally {
        clearTimeout(relogio);
        sinal.removeEventListener('abort', parar);
      }
    }
    const erro = new Error('Não consegui baixar a foto ' + foto.nome + '.');
    erro.foto = foto; erro.causa = ultimo;
    throw erro;
  }

  // Busca algumas ao mesmo tempo, mas entrega na ordem. A foto que não veio sai como { foto, erro },
  // para não derrubar as outras. Várias falhas seguidas = o Google parou de entregar: não insiste no resto.
  const FALHAS_SEGUIDAS = 6;
  async function* emOrdem(plano, fotos, paralelo, sinal, aoAndar) {
    const fila = [];
    let i = 0;
    while (fila.length || (i < fotos.length && !plano.desistiu)) {
      while (i < fotos.length && fila.length < paralelo && !plano.desistiu) {
        const foto = fotos[i++];
        const p = buscar(foto, sinal, aoAndar).catch((erro) => {
          if (erro.name === 'AbortError') throw erro;
          return { foto, erro };
        });
        p.catch(() => {});
        fila.push(p);
      }
      const r = await fila.shift();
      plano.seguidas = r.erro ? (plano.seguidas || 0) + 1 : 0;
      plano.desistiu = plano.seguidas >= FALHAS_SEGUIDAS;
      yield r;
    }
    while (i < fotos.length) yield { foto: fotos[i++], erro: new Error('não tentei') };
  }

  /* ───────────── ZIP sem compressão (JPEG não encolhe) ───────────── */

  const txt = new TextEncoder();
  const limpo = (s) => String(s).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '') || 'foto';

  function cabecalho(central, f, crc, onde, quando) {
    const nome = txt.encode(f.caminho);
    const b = new Uint8Array((central ? 46 : 30) + nome.length);
    const v = new DataView(b.buffer);
    let p = 0;
    const u16 = (x) => { v.setUint16(p, x, true); p += 2; };
    const u32 = (x) => { v.setUint32(p, x, true); p += 4; };
    u32(central ? 0x02014b50 : 0x04034b50);
    if (central) u16(20);
    u16(20); u16(0x0800); u16(0); // versão, nomes em UTF-8, sem compressão
    u16((quando.getHours() << 11) | (quando.getMinutes() << 5) | (quando.getSeconds() >> 1));
    u16(((quando.getFullYear() - 1980) << 9) | ((quando.getMonth() + 1) << 5) | quando.getDate());
    u32(crc); u32(f.bytes); u32(f.bytes); u16(nome.length); u16(0);
    if (central) { u16(0); u16(0); u16(0); u32(0); u32(onde); }
    b.set(nome, p);
    return b;
  }
  async function* montarZip(vindas, aoEntrar) {
    const quando = new Date(), indice = [];
    let onde = 0;
    for await (const r of vindas) {
      if (r.erro) continue;
      const c = cabecalho(false, r.foto, r.crc, 0, quando);
      indice.push(cabecalho(true, r.foto, r.crc, onde, quando));
      onde += c.length + r.dados.length;
      yield c;
      yield r.dados;
      aoEntrar(r.foto);
    }
    if (!indice.length) throw new Error('nenhuma foto veio');
    const tam = indice.reduce((n, b) => n + b.length, 0);
    for (const b of indice) yield b;
    const fim = new Uint8Array(22), v = new DataView(fim.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, indice.length, true); v.setUint16(10, indice.length, true);
    v.setUint32(12, tam, true); v.setUint32(16, onde, true);
    yield fim;
  }

  /* ───────────── entregar ao navegador ───────────── */

  let servico = null;
  async function ligarServico() {
    if (servico) return servico;
    if (SAFARI || !('serviceWorker' in navigator)) return null;
    try {
      const reg = await navigator.serviceWorker.register('sw.js?v=2');
      const sw = reg.installing || reg.waiting || reg.active; // o mais novo
      if (sw.state !== 'activated') {
        await Promise.race([
          new Promise((ok) => sw.addEventListener('statechange', () => sw.state === 'activated' && ok())),
          dormir(8000).then(() => { throw new Error('demorou'); }),
        ]);
      }
      servico = reg;
    } catch (e) { servico = null; }
    return servico;
  }

  function salvarPorServico(nome, partes) {
    return new Promise((ok, falha) => {
      const canal = new MessageChannel();
      const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      const quadro = document.createElement('iframe');
      quadro.hidden = true;
      const vivo = setInterval(() => servico.active && servico.active.postMessage({ tipo: 'vivo' }), 10000);
      const acabar = (f, x) => { clearInterval(vivo); setTimeout(() => quadro.remove(), 60000); f(x); };
      canal.port1.onmessage = async (ev) => {
        if (ev.data.tipo === 'pronto') {
          quadro.src = '__baixar/' + id;
          document.body.appendChild(quadro);
        } else if (ev.data.tipo === 'cancelou') {
          acabar(falha, new DOMException('cancelado', 'AbortError'));
        } else if (ev.data.tipo === 'puxa') {
          try {
            const { value, done } = await partes.next();
            if (done) { canal.port1.postMessage({ tipo: 'fim' }); acabar(ok); }
            else canal.port1.postMessage({ tipo: 'dados', dados: value.buffer }, [value.buffer]);
          } catch (e) {
            canal.port1.postMessage({ tipo: 'erro' });
            acabar(falha, e);
          }
        }
      };
      servico.active.postMessage({ tipo: 'novo', id, nome }, [canal.port2]);
    });
  }

  function salvarBlob(nome, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
  }

  /* ───────────── plano: como dividir ───────────── */

  function dividir(fotos, maxBytes, maxFotos) {
    const partes = [];
    let atual = [], soma = 0;
    fotos.forEach((f) => {
      if (atual.length && (soma + f.bytes > maxBytes || atual.length >= maxFotos)) { partes.push(atual); atual = []; soma = 0; }
      atual.push(f); soma += f.bytes;
    });
    if (atual.length) partes.push(atual);
    return partes;
  }
  function podeCompartilhar() {
    try { return !!navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(4)], 'a.jpg', { type: 'image/jpeg' })] }); } catch (e) { return false; }
  }

  async function planejar(fotos) {
    // nomes finais, sem repetir dentro da mesma pasta
    const usados = new Set();
    const lista = fotos.map((f) => {
      const pasta = f.pasta ? f.pasta.split('/').map(limpo).join('/') + '/' : '';
      const nome = limpo(f.nome), ponto = nome.lastIndexOf('.');
      let caminho = pasta + nome;
      for (let k = 2; usados.has(caminho.toLowerCase()); k++) {
        caminho = pasta + (ponto > 0 ? nome.slice(0, ponto) + ' (' + k + ')' + nome.slice(ponto) : nome + ' (' + k + ')');
      }
      usados.add(caminho.toLowerCase());
      return Object.assign({}, f, { nome, caminho });
    });
    let modo, partes;
    if (IOS && podeCompartilhar()) { modo = 'fotos'; partes = dividir(lista, 160 * MB, 5); }
    else if (ANDROID || lista.length === 1) { modo = 'arquivos'; partes = [lista]; }
    else if (await ligarServico()) { modo = 'zip'; partes = dividir(lista, (CFG.PARTE_MB || 2000) * MB, 20000); }
    else { modo = 'zip-mem'; partes = dividir(lista, (IOS ? 200 : 500) * MB, 20000); }
    return { modo, partes, fotos: lista, bytes: lista.reduce((n, f) => n + f.bytes, 0) };
  }

  /**
   * Baixa a parte k do plano. Uma foto que falha não impede as outras.
   * op: { nome, sinal, aoAndar(bytes), aoTerminarFoto(foto), pedirToque(arquivos) → Promise }
   */
  async function baixarParte(plano, k, op) {
    const vindas = emOrdem(plano, plano.partes[k], IOS || ANDROID ? 2 : 4, op.sinal, op.aoAndar);
    const boas = [];
    if (plano.modo === 'arquivos') {
      for await (const r of vindas) {
        if (r.erro) continue;
        salvarBlob(r.foto.nome, new Blob([r.dados], { type: tipo(r.foto.nome) }));
        op.aoTerminarFoto(r.foto);
        await dormir(350); // o navegador ignora downloads colados um no outro
      }
      return;
    }
    if (plano.modo === 'fotos') {
      const arquivos = [];
      for await (const r of vindas) {
        if (r.erro) continue;
        arquivos.push(new File([r.dados], r.foto.nome, { type: tipo(r.foto.nome) }));
        boas.push(r.foto);
      }
      if (!boas.length) return;
      await op.pedirToque(arquivos); // o iPhone só deixa salvar depois de um toque
      boas.forEach(op.aoTerminarFoto);
      return;
    }
    // fotos do ZIP só contam como baixadas quando o arquivo fecha
    const partes = montarZip(vindas, (f) => boas.push(f));
    if (plano.modo === 'zip') await salvarPorServico(op.nome, partes);
    else {
      const blobs = [];
      for await (const b of partes) blobs.push(new Blob([b]));
      salvarBlob(op.nome, new Blob(blobs, { type: 'application/zip' }));
    }
    boas.forEach(op.aoTerminarFoto);
  }

  window.Baixador = { planejar, baixarParte, limpo, IOS, ANDROID, CELULAR: IOS || ANDROID };
})();
