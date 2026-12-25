/* BridgeAdvisor AI: the screens, the same as in the Android app. */
(function () {
  'use strict';
  const B = self.Bridge, $ = id => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem('bridge.' + k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('bridge.' + k, v); } catch (e) { /* private window */ } },
    del(k) { try { localStorage.removeItem('bridge.' + k); } catch (e) { /* private window */ } }
  };

  /* ------------------------------------------------ language */
  const asked = new URLSearchParams(location.search).get('lang');
  if (asked === 'he' || asked === 'en') { store.set('lang', asked); history.replaceState(history.state, '', location.pathname); }
  let lang = asked === 'he' || asked === 'en' ? asked : store.get('lang');
  if (lang !== 'he' && lang !== 'en') lang = /^(he|iw)/i.test(navigator.language || '') ? 'he' : 'en';
  const t = (key, ...args) => {
    const s = STR[lang][key];
    return args.length ? s.replace(/%(?:(\d)\$[ds]|%)/g, (m, n) => n ? args[n - 1] : '%') : s;
  };

  /* ------------------------------------------------ text for cards, safe inside Hebrew sentences */
  const SUITS = ['♠', '♥', '♦', '♣'].map(s => s + '\uFE0E');        // plain text symbols instead of emoji
  const ltr = s => '\u2066' + s + '\u2069';
  const rankText = r => ({ 14: 'A', 13: 'K', 12: 'Q', 11: 'J' })[r] || String(r);
  const cardText = (s, r) => SUITS[s] + rankText(r);
  const strainText = s => s === 4 ? t('notrump') : SUITS[s];
  const red = s => s === 1 || s === 2;
  const handText = suits => ltr(suits.map((m, s) => {
    let x = '';
    for (let r = 14; r >= 2; r--) if (m & (1 << r)) x += rankText(r);
    return SUITS[s] + (x || '—');
  }).join('  '));
  const names = () => ['north', 'east', 'south', 'west'].map(k => t(k));
  const range = (low, high, top) => low === high ? String(low) : high === top ? low + '+' : low + '–' + high;
  /** "15–17 HCP · ♠ 5+" or "no information". */
  function hintText(h) {
    if (h.isEmpty()) return t('real_unknown');
    const parts = [];
    if (h.minHcp > 0 || h.maxHcp < 37) parts.push(t('real_points') + ' ' + ltr(range(h.minHcp, h.maxHcp, 37)));
    for (let s = 0; s < 4; s++) if (h.minLen[s] !== 0 || h.maxLen[s] !== 13) parts.push(ltr(SUITS[s] + ' ' + range(h.minLen[s], h.maxLen[s], 13)));
    return parts.join(' · ');
  }
  function resultText(contract, need, taken) {
    const diff = taken - need;
    return t(diff === 0 ? 'play_made' : diff > 0 ? 'play_over' : 'play_down', contract, taken, Math.abs(diff));
  }

  /* ------------------------------------------------ page building */
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) e[k] = v;
      else if (k === 'class') e.className = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
    return e;
  }
  const btn = (id, cls, text, onclick, props) => h('button', { id, type: 'button', class: cls, onclick, ...props }, text);
  const p = (cls, text, props) => h('p', { class: cls, ...props }, text);
  const h2 = text => h('h2', {}, text);
  const spinner = () => h('span', { class: 'spin', 'aria-hidden': 'true' });
  const langButton = () => btn('lang', 'line', t('other_language'), () => { lang = lang === 'he' ? 'en' : 'he'; store.set('lang', lang); render(); }, { lang: lang === 'he' ? 'en' : 'he' });
  const backButton = () => btn('back', 'line', t('play_back'), () => history.back());
  const head = (title, ...buttons) => h('header', {}, h('h1', {}, title), h('div', { class: 'tools' }, buttons));
  function select(id, label, items, value, onchange) {
    const s = h('select', { id });
    items.forEach((x, i) => s.add(new Option(x, i, false, i === value)));
    s.value = value;
    s.onchange = () => onchange(+s.value);
    return h('label', { class: 'field' }, h('span', {}, label.trim()), s);
  }
  const LEVELS = ['1', '2', '3', '4', '5', '6', '7'];
  const strains = () => [0, 1, 2, 3, 4].map(strainText);

  /** A message that must be answered. buttons: [text, action, main?] */
  function ask(title, body, buttons) {
    const d = h('dialog', { 'aria-label': title || null });
    const close = action => () => { d.close(); if (action) action(); };
    d.append(...[title && h('h2', {}, title), body, h('div', { class: 'answers' }, buttons.map(([text, action, main]) => btn(null, main ? 'gold' : 'line', text, close(action))))].filter(Boolean));
    d.onclose = () => d.remove();
    document.body.append(d);
    d.showModal();
    return d;
  }

  /* ------------------------------------------------ the solver */
  const solver = (() => {
    let w = null, next = 1;
    const waiting = new Map();
    const fail = message => { const all = [...waiting.values()]; waiting.clear(); if (w) w.terminate(); w = null; all.forEach(f => f(null, message)); };
    function start() {
      w = new Worker('worker.js');
      w.onmessage = e => {
        const f = waiting.get(e.data.id);
        if (e.data.error) return fail(e.data.error);      // a solver that failed once is not used again
        if (f) f(e.data.step);
      };
      w.onerror = e => { e.preventDefault(); fail(e.message || 'worker'); };
    }
    return {
      warmUp() { if (!w) start(); },
      ask(job, a, answer) { if (!w) start(); const id = next++; waiting.set(id, answer); w.postMessage({ id, job, a }); return id; },
      done(id) { waiting.delete(id); },
      stop(id) { waiting.delete(id); if (w) w.postMessage({ job: 'stop' }); }
    };
  })();

  /* ------------------------------------------------ cards to tap: one suit after the other, 7 in a row */
  function picker(cards, onCard, marked) {
    const box = h('div', { class: 'picker', dir: 'ltr' }), at = {};
    for (let s = 0; s < 4; s++) {
      if (!cards[s]) continue;
      const row = h('div', { class: 'suit' });
      for (let r = 14; r >= 2; r--) {
        if (!(cards[s] & (1 << r))) continue;
        const b = btn('c' + s + '-' + r, 'pc' + (red(s) ? ' red' : ''), h('b', {}, cardText(s, r)), () => onCard(s, r));
        at[s * 16 + r] = b;
        if (marked) mark(s, r, null, !!(marked[s] & (1 << r)));
        row.append(b);
      }
      box.append(row);
    }
    /** Changes one card in place: a small text under it, and a gold background. */
    function mark(s, r, note, gold) {
      const b = at[s * 16 + r];
      if (!b) return;
      b.classList.toggle('on', gold);
      if (marked) b.setAttribute('aria-pressed', gold);
      while (b.childNodes.length > 1) b.lastChild.remove();
      if (note) note.forEach(x => b.append(h('small', {}, x)));
    }
    return { box, mark };
  }

  /* ------------------------------------------------ a trick on the table. West is always on the left */
  function compass(cardOf, look) {
    const hand = n => {
      const c = cardOf(n), l = look(n);
      return h('div', { class: 'seat s' + n + (l.name ? ' next' : '') }, h('span', {}, names()[n]),
        h('div', { class: 'card' + (c ? '' : ' none') + (c && red(c[0]) ? ' red' : '') + (l.card ? ' strong' : '') }, c ? cardText(c[0], c[1]) : ''));
    };
    return h('div', { class: 'compass', dir: 'ltr' }, [0, 3, 1, 2].map(hand));
  }
  const ORDER = [3, 0, 1, 2];                                        // W N E S
  function trickTable(tricks, onRow, chosen) {
    return h('table', { class: 'tricks', dir: 'ltr' },
      h('thead', {}, h('tr', {}, h('th', {}, '#'), ORDER.map(n => h('th', {}, names()[n])), h('th', {}, t('play_col_total')))),
      h('tbody', {}, tricks.map((k, i) => h('tr', { class: i === chosen ? 'chosen' : null, onclick: onRow && (() => onRow(i)) },
        h('td', {}, onRow ? btn('row' + i, 'plain', String(i + 1), null, { 'aria-label': t('web_trick', i + 1) }) : String(i + 1)),
        ORDER.map(n => h('td', { class: (n === k.winner ? 'win' : '') + (n === k.leader ? ' led' : '') }, cardText(k.suit[n], k.rank[n]))),
        h('td', {}, k.nsTotal + '–' + k.ewTotal)))));
  }

  /* ------------------------------------------------ main screen: all four hands are known */
  const main = { deal: B.Deal.random(), level: 2, strain: 4, declarer: 2, table: null, leads: null, status: null, busy: false };

  const readDeal = () => main.deal.map(B.Deal.normalize);
  function setDeal(d) { main.deal = d; main.table = main.leads = main.status = null; render(); }
  function validDeal() {
    const d = readDeal(), x = B.Deal.validate(d);
    main.status = x && (() => x.type === 'char' ? t('err_bad_char', x.card, names()[x.hand], SUITS[x.suit])
      : x.type === 'duplicate' ? t('err_duplicate', ltr(SUITS[x.suit] + x.card.replace('T', '10')))
      : t('err_count', names()[x.hand], x.count));
    return x ? null : d;
  }
  function solve(job, args, done) {
    main.busy = true;
    render();
    const id = solver.ask(job, args, (res, error) => {
      solver.done(id);
      main.busy = false;
      if (error) main.status = () => t('err_engine', error);
      else done(res);
      if (screen === 'main') render();
    });
  }

  function fitText(input) {                                         // long suits get smaller letters, as in the app
    const room = input.clientWidth - 6;
    if (room <= 0) return;
    const c = fitText.c || (fitText.c = document.createElement('canvas').getContext('2d'));
    c.font = '600 16px system-ui, sans-serif';
    const need = c.measureText(input.value).width;
    input.style.fontSize = need > room ? Math.max(16 * room / need, 7) + 'px' : '';
  }

  function handsTable() {
    const n = names(), label = k => { const d = readDeal(); return t('hand_label', n[k], B.Deal.hcp(d, k), d.slice(k * 4, k * 4 + 4).join('').length); };
    const labels = [];
    const rows = [0, 1, 2, 3].map(k => h('tr', {}, labels[k] = h('th', { dir: 'auto' }, label(k)), [0, 1, 2, 3].map(s => {
      const i = h('input', { id: 'in' + k + s, type: 'text', maxlength: 16, placeholder: '—', autocapitalize: 'characters', autocomplete: 'off', autocorrect: 'off',
        spellcheck: 'false', enterkeyhint: 'next', 'aria-label': n[k] + ' ' + SUITS[s] });
      i.value = main.deal[k * 4 + s];
      i.oninput = () => {
        main.deal[k * 4 + s] = i.value;
        fitText(i);
        labels[k].textContent = label(k);
        main.table = main.leads = null;
        document.querySelectorAll('.answer').forEach(e => e.remove());
      };
      return h('td', {}, i);
    })));
    return h('table', { class: 'hands', dir: 'ltr' }, h('tr', {}, h('td'), SUITS.map((s, i) => h('th', { class: red(i) ? 'red' : null }, s))), rows);
  }

  function tableView(res) {
    return h('div', { class: 'panel answer' }, h('table', { class: 'result', dir: 'ltr' },
      h('tr', {}, h('td'), [0, 1, 2, 3, 4].map(s => h('th', { class: red(s) ? 'red' : null }, strainText(s)))),
      names().map((n, k) => h('tr', {}, h('th', { class: 'win' }, n), [0, 1, 2, 3, 4].map(s => h('td', { class: res[s * 4 + k] >= 7 ? 'win' : null }, res[s * 4 + k]))))),
    p('small', t('table_note')));
  }

  function leadsView(x) {
    const leads = [], n = names();
    for (let i = 0; i < x.res.length; i += 3) leads.push(x.res.slice(i, i + 3));
    leads.sort((a, b) => b[2] - a[2] || a[0] - b[0] || b[1] - a[1]);    // best for the defence first
    return h('div', { class: 'panel answer' }, p('bold', t('leads_title', n[(x.declarer + 1) % 4], ltr(strainText(x.strain)), n[x.declarer])),
      h('ul', { class: 'leads' }, leads.map(l => h('li', { class: l[2] === leads[0][2] ? 'bold' : null },
        h('bdi', { dir: 'ltr', class: red(l[0]) ? 'red' : null }, cardText(l[0], l[1])), h('span', {}, t('lead_line', l[2], 13 - l[2]) + (l[2] === leads[0][2] ? '  ★' : ''))))),
      p('small', t('leads_note')));
  }

  function loadGame() {
    const text = store.get('game');
    if (!text) return null;
    try { return B.RealGame.fromState(JSON.parse(text)); } catch (e) { store.del('game'); store.del('dummy'); return null; }
  }
  function loadDummy() {
    try { const d = JSON.parse(store.get('dummy')); if (Array.isArray(d) && d.length === 4 && d.every(Number.isInteger)) return d; } catch (e) { /* start again */ }
    return [0, 0, 0, 0];
  }

  const screens = {
    main() {
      const saved = loadGame(), off = { disabled: main.busy }, bare = inApp ? h('span', {}, t('app_name')) : h('a', { href: lang === 'he' ? '/he/' : '/', title: t('web_home') }, t('app_name'));
      return [head(bare, langButton()), p('', t('subtitle')),
        btn('real', 'gold', t('btn_real'), () => { setup = newSetup(); go('setup'); }),
        saved && btn('continue', 'gold', t('btn_continue', ltr(saved.level + strainText(saved.strain)), names()[saved.declarer], saved.tricks.length), () => {
          const g = loadGame();
          if (!g) return render();
          real = { game: g, dummy: loadDummy() };
          go('real');
        }),
        h2(t('section_hands')), p('small', t('hands_hint')), handsTable(),
        h('div', { class: 'row' }, btn('random', 'felt', t('btn_random'), () => setDeal(B.Deal.random()), off), btn('clear', 'felt', t('btn_clear'), () => setDeal(Array(16).fill('')), off)),
        h2(t('section_table')),
        btn('table', 'gold', t('btn_table'), () => { const d = validDeal(); if (!d) return render(); main.table = null; solve('table', [B.Deal.toPbn(d)], res => { main.table = res; }); }, off),
        main.table && tableView(main.table),
        h2(t('section_lead')),
        h('div', { class: 'row' }, select('level', t('label_level'), LEVELS, main.level, v => { main.level = v; }), select('strain', t('label_strain'), strains(), main.strain, v => { main.strain = v; })),
        select('declarer', t('label_declarer'), names(), main.declarer, v => { main.declarer = v; }),
        btn('lead', 'gold', t('btn_lead'), () => {
          const d = validDeal(), { strain, declarer } = main;
          if (!d) return render();
          main.leads = null;
          solve('leads', [B.Deal.toPbn(d), strain, (declarer + 1) % 4], res => { main.leads = { res, strain, declarer }; });
        }, off),
        btn('play', 'gold', t('btn_play'), () => { const d = validDeal(); if (!d) return render(); startPlay(d); go('play'); }, off),
        main.busy && h('div', { class: 'center' }, spinner()),
        main.leads && leadsView(main.leads),
        p('error', main.status ? main.status() : '', { role: 'alert' }),
        apple && !inApp && store.get('noInstall') !== '1' && h('section', { class: 'panel', id: 'install' }, h2(t('web_title')), h('ol', {}, ['web1', 'web2', 'web3'].map(k => h('li', {}, t(k)))),
          btn('hideInstall', 'line', t('web_hide'), () => { store.set('noInstall', '1'); render(); })),
        h('footer', {}, t('web_footer') + ' · ', h('a', { href: 'DDS-LICENSE-APACHE-2.0.txt' }, t('web_license')))];
    },

    /* ---------------------------------------------- the 13 tricks of a contract */
    play() {
      const { contract, tricks, step, level, declarer, error } = play, k = tricks[step], n = names(), ready = tricks.length === 13;
      const contractText = ltr(contract());
      const show = i => { if (i >= 0 && i < tricks.length) { play.step = i; render(); } };
      return [head(t('play_contract', contractText, n[declarer]), backButton()),
        h('div', { class: 'under' }, p('', t('play_need', 6 + level)), langButton()),
        ready && p('panel gold-text', resultText(contractText, 6 + level, declarer % 2 === 0 ? tricks[12].nsTotal : tricks[12].ewTotal), { role: 'status' }),
        error && p('error', t('err_engine', error), { role: 'alert' }),
        !ready && !error && h('div', { class: 'busy' }, spinner(), t('play_calculating', tricks.length + 1)),
        h('div', { class: 'panel trick' + (k ? '' : ' empty') }, k && [p('gold-text big', t('play_step', step + 1)), p('', t('play_leads', n[k.leader])),
          compass(i => [k.suit[i], k.rank[i]], i => ({ name: i === k.winner, card: i === k.winner })),
          p('gold-text', t('play_wins', n[k.winner])), p('', t('play_score', k.nsTotal, k.ewTotal))]),
        h('div', { class: 'row' }, btn('prev', 'felt', t('play_prev'), () => show(step - 1), { disabled: step === 0 }), btn('next', 'gold', t('play_next'), () => show(step + 1), { disabled: step + 1 >= tricks.length })),
        h2(t('play_all')), p('small', t('play_list_hint')), h('div', { class: 'panel' }, trickTable(tricks, i => { show(i); scrollTo(0, 0); }, step)), p('small', t('play_note'))];
    },

    /* ---------------------------------------------- start of a real game */
    setup() {
      const x = setup, n = names();
      const change = f => v => { f(v); render(); };
      const mode = (id, value, text) => { const i = h('input', { id, type: 'radio', name: 'mode', checked: x.iDeclare === value }); i.onchange = change(() => { x.iDeclare = value; }); return h('label', { class: 'radio' }, i, h('span', {}, text)); };
      const cards = picker([0x7FFC, 0x7FFC, 0x7FFC, 0x7FFC], (s, r) => {
        const on = !(x.cards[s] & (1 << r));
        if (on && B.count(x.cards) === 13) { counter.after(warn); return; }
        x.cards[s] ^= 1 << r;
        warn.remove();
        cards.mark(s, r, null, on);
        counter.textContent = countText();
      }, x.cards);
      const countText = () => t('real_count', B.count(x.cards), x.cards.reduce((a, m) => a + B.hcp(m), 0));
      const counter = p('', countText(), { role: 'status' }), warn = p('error', t('real_already_13'), { role: 'alert' });
      return [head(t('real_title'), langButton(), backButton()), p('', t('real_intro')),
        btn('auction', 'gold', t(x.auction ? 'btn_auction_edit' : 'btn_auction'), () => { auction = { a: x.auction ? B.Auction.fromState(x.auction) : new B.Auction(0), seat: x.seat }; go('auction'); }),
        h2(t('real_mode')), h('div', { role: 'radiogroup', 'aria-label': t('real_mode') }, mode('rbDeclarer', true, t('real_mode_declarer')), mode('rbDefence', false, t('real_mode_defence'))),
        h2(t('real_contract')),
        h('div', { class: 'row' }, select('level', t('real_level'), LEVELS, x.level, v => { x.level = v; }), select('strain', t('label_strain'), strains(), x.strain, v => { x.strain = v; })),
        select('seat', t('real_seat'), n, x.seat, change(v => { x.seat = v; })),
        !x.iDeclare && select('side', t('real_declarer_side'), [t('real_declarer_right'), t('real_declarer_left')], x.side, change(v => { x.side = v; })),
        h2(t('real_my_cards')), h('div', { class: 'sticky' }, counter), cards.box,
        btn('clearMine', 'felt', t('btn_clear'), () => { x.cards = [0, 0, 0, 0]; render(); }),
        h2(t('real_bidding')), p('', t('real_bidding_hint')),
        [1, 2, 3].map(i => { const k = (x.seat + i) % 4, name = playerName(k); return btn('hint' + i, 'felt start', t('real_hint_line', name, hintText(x.hints[k])), () => askHints(name, x.hints[k], v => { x.hints[k] = v; render(); })); }),
        btn('start', 'gold', t('real_start'), startGame)];
    },

    /* ---------------------------------------------- the bidding, call by call */
    auction() {
      const { a, seat } = auction, n = names(), over = a.isOver(), next = a.calls.length;
      const call = c => () => { if (a.isLegal(c)) { a.add(c); render(); } };
      const callText = c => c === B.PASS ? t('auction_pass') : c === B.DOUBLE ? 'X' : c === B.REDOUBLE ? 'XX' : ltr(B.levelOf(c) + strainText(B.strainOf(c)));
      const cells = Array(ORDER.indexOf(a.dealer)).fill('').concat(a.calls.map(c => [callText(c), B.isBid(c) ? 'bold' : '']), over ? [] : [['?', 'win']]), rows = [];
      for (let i = 0; i < cells.length; i += 4) rows.push(h('tr', {}, [0, 1, 2, 3].map(j => { const c = cells[i + j] || ''; return h('td', { class: c[1] }, c[0] || ''); })));
      const sheet = h('table', { class: 'calls panel', dir: 'ltr' }, h('thead', {}, h('tr', {}, ORDER.map(i => h('th', { class: i === seat ? 'win' : null }, n[i])))), h('tbody', {}, rows));
      const out = [head(t('auction_title'), backButton()), select('seat', t('auction_seat'), n, seat, v => { auction.seat = v; render(); }), select('dealer', t('auction_dealer'), n, a.dealer, v => { a.dealer = v; render(); }), sheet];
      if (!over) {
        const k = a.toCall();
        out.push(p('prompt', k === seat ? t('auction_my_turn') : t('auction_turn', n[k]), { role: 'status' }),
          // the name on the button makes it hard to forget the pass of another player
          h('div', { class: 'row pass' }, btn('pass', 'gold', t('auction_player_pass', k === seat ? t('auction_me') : n[k]), call(B.PASS)),
            btn('double', 'line', t('auction_double'), call(B.DOUBLE), { disabled: !a.isLegal(B.DOUBLE) }), btn('redouble', 'line', t('auction_redouble'), call(B.REDOUBLE), { disabled: !a.isLegal(B.REDOUBLE) })),
          h('div', { class: 'pad', dir: 'ltr' }, [1, 2, 3, 4, 5, 6, 7].flatMap(l => [3, 2, 1, 0, 4].map(s => { const c = B.bidOf(l, s); return btn('b' + c, 'pc' + (red(s) ? ' red' : ''), h('b', {}, callText(c)), call(c), { disabled: !a.isLegal(c) }); }))));
      } else {
        const c = a.contract();
        if (!c) out.push(p('prompt', t('auction_passed_out'), { role: 'status' }));
        else {
          const dummy = (c.declarer + 2) % 4, hints = B.AuctionHints.read(a);
          out.push(p('prompt', t('play_contract', ltr(c.level + strainText(c.strain) + ['', ' X', ' XX'][c.doubled]), n[c.declarer]), { role: 'status' }),
            p('', t('auction_roles', n[dummy], n[(c.declarer + 1) % 4])), p('', t(seat === c.declarer ? 'auction_me_declarer' : seat === dummy ? 'auction_me_dummy' : 'auction_me_defence', n[c.declarer])),
            p('learned', t('auction_learned')), h('ul', { class: 'learned' }, [1, 2, 3].map(i => { const k = (seat + i) % 4; return h('li', {}, t('real_hint_line', n[k], hintText(hints[k]))); })),
            seat !== dummy && btn('use', 'gold', t('auction_use'), () => { useAuction(a, seat); history.back(); }));
        }
      }
      out.push(h('div', { class: 'row' }, btn('undo', 'line', t('auction_undo'), () => { a.undo(); render(); }, { disabled: !next }), btn('clear', 'line', t('btn_clear'), () => { a.clear(); render(); }, { disabled: !next })));
      return out;
    },

    /* ---------------------------------------------- a real game, card by card */
    real() {
      const g = real.game, n = names(), phase = g.phase(), dummy = g.dummy(), contract = ltr(g.level + strainText(g.strain));
      if (phase === 'over') { store.del('game'); store.del('dummy'); } else keepGame();
      const refresh = () => render();
      let prompt, cards, done = null, advice = null;
      if (phase === 'over') {
        prompt = resultText(contract, g.need(), g.declarerTricks());
        cards = picker([0, 0, 0, 0], () => {});
      } else if (phase === 'dummy') {
        const text = () => t('real_enter_dummy', n[dummy], B.count(real.dummy));
        prompt = text();
        done = btn('dummyDone', 'gold', t('real_dummy_done'), () => { g.setDummy(real.dummy); real.dummy = [0, 0, 0, 0]; refresh(); }, { disabled: B.count(real.dummy) !== 13 });
        cards = picker(g.unseen(), (s, r) => {
          const on = !(real.dummy[s] & (1 << r));
          if (on && B.count(real.dummy) === 13) return;
          real.dummy[s] ^= 1 << r;
          cards.mark(s, r, null, on);
          $('prompt').textContent = text();
          done.disabled = B.count(real.dummy) !== 13;
          keepGame();
        }, real.dummy);
      } else {
        const hand = g.toPlay(), mine = g.isMine(hand);
        prompt = !mine ? t('real_other_turn', n[hand]) : hand === g.me ? t('real_my_turn') : t('real_dummy_turn', n[hand]);
        cards = picker(g.playable(), (s, r) => { if (g.playable()[s] & (1 << r)) { g.play(s, r); refresh(); } });
        if (mine) advice = startAdvice(g, cards);
      }
      // between tricks the last one stays on the table, faded
      const last = g.current.count === 0 && g.tricks.length > 0, k = last ? g.tricks[g.tricks.length - 1] : g.current, playing = phase === 'lead' || phase === 'play';
      return [head(t('play_contract', contract, n[g.declarer]), backButton()),
        h('div', { class: 'under' }, p('', g.iAmDeclarer() ? t('real_goal_declarer', g.need()) : t('real_goal_defence', 14 - g.need())), langButton()),
        p('mid', t('real_score', g.declarerTricks(), g.defenceTricks())),
        h('div', { class: 'panel trick' + (last ? ' last' : '') }, p('gold-text', last ? t('real_last_trick', n[k.winner]) : t('play_step', g.tricks.length + 1)),
          compass(i => k.suit[i] >= 0 ? [k.suit[i], k.rank[i]] : null, i => { const turn = playing && i === g.toPlay(); return { name: turn, card: (turn && k.suit[i] < 0) || (last && i === k.winner) }; })),
        g.isKnown(dummy) && p('mid', t('real_dummy_hand', n[dummy], handText(g.remaining(dummy)))),
        p('mid', t('real_my_hand', n[g.me], handText(g.remaining(g.me)))),
        p('prompt', prompt, { id: 'prompt', role: 'status' }), advice && advice.text, cards.box, advice && advice.note, done,
        h('div', { class: 'row' }, btn('undo', 'felt', t('real_undo'), () => { g.undo(); real.dummy = [0, 0, 0, 0]; refresh(); }, { disabled: !g.canUndo() }),
          btn('hints', 'felt', t('real_bidding'), chooseHints, { disabled: phase === 'over' })),
        g.tricks.length > 0 && [h2(t('real_tricks')), h('div', { class: 'panel' }, trickTable(g.tricks))], p('small', t('real_note'))].flat();
    }
  };

  /* ------------------------------------------------ the 13 tricks */
  let play = null;
  function startPlay(deal) {
    const { strain, declarer } = main, level = main.level + 1;
    const x = play = { level, declarer, contract: () => level + strainText(strain), tricks: [], step: 0, error: null, id: 0 };
    x.id = solver.ask('play', [deal, strain, declarer], (trick, error) => {
      if (error) x.error = error; else x.tricks.push(trick);
      if (x.tricks.length === 13) solver.done(x.id);
      if (play === x && screen === 'play') render();
    });
  }

  /* ------------------------------------------------ start of a real game */
  let setup = null, auction = null, real = null;
  const newSetup = () => ({ iDeclare: true, level: 2, strain: 4, seat: 2, side: 0, cards: [0, 0, 0, 0], hints: [0, 1, 2, 3].map(() => new B.Hints()), auction: null });
  // first item: declarer on my right, so I make the opening lead
  const declarer = () => setup.iDeclare ? setup.seat : (setup.seat + (setup.side === 1 ? 1 : 3)) % 4;
  function playerName(hand) {
    const d = declarer();
    return t('real_player', names()[hand], t(hand === d ? 'real_role_declarer' : hand === (d + 2) % 4 ? 'real_role_dummy' : hand === (setup.seat + 2) % 4 ? 'real_role_partner' : 'real_role_defender'));
  }
  /** Fills in the contract, the seats and the hints from the bidding screen. */
  function useAuction(a, me) {
    const c = a.contract();
    Object.assign(setup, { auction: a.toState(), level: c.level - 1, strain: c.strain, seat: me, iDeclare: me === c.declarer, hints: B.AuctionHints.read(a) });
    if (me !== c.declarer) setup.side = c.declarer === (me + 1) % 4 ? 1 : 0;
  }
  function startGame() {
    const x = setup;
    if (B.count(x.cards) !== 13) return ask(null, p('', t('real_need_13_now', B.count(x.cards))), [[t('real_ok'), null, true]]);
    const open = () => {
      const g = new B.RealGame(x.level + 1, x.strain, declarer(), x.seat, x.cards);
      for (let k = 0; k < 4; k++) if (k !== x.seat) g.hints[k] = x.hints[k];
      real = { game: g, dummy: [0, 0, 0, 0] };
      go('real');
    };
    const saved = loadGame();
    if (!saved || !saved.canUndo()) return open();                   // no card played yet: nothing to lose
    ask(null, p('', t('real_replace_question')), [[t('real_replace'), open, true], [t('real_cancel'), null]]);
  }

  /** Asks what the bidding tells about one hidden hand: points and suit lengths. */
  function askHints(player, old, save) {
    const boxes = [], numbers = (top, value, label) => {
      const s = h('select', { 'aria-label': label });
      for (let i = 0; i <= top; i++) s.add(new Option(i, i));
      s.value = value;
      return s;
    };
    const rows = [0, 1, 2, 3, 4].map(i => {
      const label = i === 0 ? t('real_points') : SUITS[i - 1], top = i === 0 ? 37 : 13;
      const low = numbers(top, i === 0 ? old.minHcp : old.minLen[i - 1], label + ' ' + t('real_min')), high = numbers(top, i === 0 ? old.maxHcp : old.maxLen[i - 1], label + ' ' + t('real_max'));
      boxes.push([low, high]);
      return h('tr', {}, h('th', {}, label), h('td', {}, low), h('td', {}, high));
    });
    ask(t('real_hints_title', player), h('div', {}, p('', t('real_hints_example')), h('table', { class: 'limits', dir: 'ltr' }, h('tr', {}, h('td'), h('th', {}, t('real_min')), h('th', {}, t('real_max'))), rows)), [
      [t('real_ok'), () => {
        const v = boxes.map(([a, b]) => [Math.min(+a.value, +b.value), Math.max(+a.value, +b.value)]);
        save(new B.Hints([v[0][0], v[0][1], ...v.slice(1).map(x => x[0]), ...v.slice(1).map(x => x[1])]));
      }, true],
      [t('real_no_info'), () => save(new B.Hints())], [t('real_cancel'), null]]);
  }
  function chooseHints() {
    const g = real.game, n = names();
    const d = ask(t('real_bidding'), h('div', { class: 'answers' }, [0, 1, 2, 3].filter(k => !g.isKnown(k)).map(k => btn(null, 'felt start', t('real_hint_line', n[k], hintText(g.hints[k])), () => {
      d.close();
      askHints(n[k], g.hints[k], v => { g.hints[k] = v; render(); });
    }))), [[t('real_cancel'), null]]);
  }

  /* ------------------------------------------------ advice */
  const MAX_DEALS = 100, MAX_MILLIS = 15000;
  let adviceId = 0;
  /** Keeps an unfinished game on the phone. */
  function keepGame() { store.set('game', JSON.stringify(real.game.toState())); store.set('dummy', JSON.stringify(real.dummy)); }
  function stopAdvice() { if (adviceId) solver.stop(adviceId); adviceId = 0; }

  function startAdvice(g, cards) {
    const busy = spinner(), line = h('span', {}, t('real_thinking')), text = h('div', { class: 'advice', role: 'status' }, busy, line), note = p('small note', '');
    // room for the results, so that the cards don't move under the finger
    g.playable().forEach((m, s) => { for (let r = 2; r <= 14; r++) if (m & (1 << r)) cards.mark(s, r, ['\u00A0', '\u00A0'], false); });
    const id = adviceId = solver.ask('advice', [g.toState(), MAX_DEALS, MAX_MILLIS], (x, error) => {
      if (id !== adviceId) return;
      if (error) { busy.remove(); line.textContent = t('err_engine', error); return; }
      if (x.finished) { busy.remove(); solver.done(id); }
      const best = x.options[0], card = ltr(cardText(best.suit, best.rank));
      if (x.deals === 0) { line.textContent = t('real_only_card', card); cards.mark(best.suit, best.rank, null, true); return; }
      x.options.forEach((o, i) => cards.mark(o.suit, o.rank, [B.percent(o, x.deals) + '%', B.average(o, x.deals).toFixed(1)], i === 0));
      line.textContent = t(g.iAmDeclarer() ? 'real_best_declarer' : 'real_best_defence', card, B.percent(best, x.deals));
      note.textContent = t('real_advice_note', x.deals) + (x.hintsIgnored ? '\n' + t('real_hints_ignored') : '');
    });
    return { text, note };
  }

  /* ------------------------------------------------ moving between the screens; the phone's Back works too */
  let screen = 'main';
  const data = { main: () => true, play: () => play, setup: () => setup, auction: () => auction, real: () => real };
  function show(name) {
    if (screen === 'play' && name !== 'play' && play) { solver.stop(play.id); play = null; }
    screen = data[name] && data[name]() ? name : 'main';
    document.querySelectorAll('dialog').forEach(d => d.close());
    render();
    scrollTo(0, 0);
  }
  function go(name) { history.pushState({ screen: name }, ''); show(name); }
  addEventListener('popstate', e => show((e.state && e.state.screen) || 'main'));

  function render() {
    stopAdvice();
    const focus = document.activeElement && document.activeElement.id;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
    $('screen').replaceChildren(...screens[screen]().flat().filter(Boolean));
    document.querySelectorAll('.hands input').forEach(fitText);
    if (focus && $(focus)) $(focus).focus({ preventScroll: true });
  }
  addEventListener('resize', () => document.querySelectorAll('.hands input').forEach(fitText));

  /* ------------------------------------------------ start */
  const ua = navigator.userAgent;
  const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const inApp = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  // Safari enlarges the page when a small text box is tapped; pinching still works there
  if (apple) document.querySelector('meta[name=viewport]').content += ', maximum-scale=1';
  if (history.state && history.state.screen) history.replaceState(null, '');
  render();
  solver.warmUp();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
