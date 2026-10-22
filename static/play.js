/* Phone client */
(function () {
  'use strict';
  var L = window.LIB, esc = L.esc, ctx = new L.Ctx();
  var OPTC = L.OPT_COLORS, LET = L.LETTERS;
  var LS = 'lib-player';
  var P = { key: null, v: 0, cv: null, view: null, local: {}, edit: {}, score: 0, lastStep: null, typing: false, polling: false };
  var app = $('app');

  function $(id) { return document.getElementById(id); }
  function store(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(function () { t.hidden = true; }, 3000); }
  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }); });
  }
  function C() { return ctx.content || { guests: [], couples: [], steps: [] }; }
  function step(ref) { return C().steps[ref] || {}; }
  function myGender() { return P.key ? ctx.gender(P.key) : undefined; }
  function g(t) { return L.gtext(t, myGender()); }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate(35); } catch (e) {} }

  P.key = load(LS);

  // ------------------------------------------------------------ views
  function bar() {
    var b = $('bar');
    if (!P.key || !ctx.players[P.key]) { b.hidden = true; return; }
    b.hidden = false;
    var h = ctx.ava(P.key, '38px') + '<div class="nm">' + esc(ctx.name(P.key)) + '</div><div class="pts">' + P.score + '</div>';
    if (h !== P.barHtml) { P.barHtml = h; b.innerHTML = h; }
  }

  function joinScreen() {
    var v = P.view || { players: [] }, taken = {};
    v.players.forEach(function (p) { taken[p.guest || p.key] = 1; });
    var c = C();
    var title = String(c.title || 'Life is beautiful').split(' ');
    var last = title.pop();
    return '<div class="hello"><span class="chip">' + esc(c.subtitle || 'WHEN WE WERE KIDS') + '</span>' +
      '<h1>' + esc(title.join(' ')) + ' <span>' + esc(last) + '</span></h1><p>Кто ты? Нажми на своё имя.</p></div>' +
      '<div class="who-grid">' + (c.guests || []).map(function (gst) {
        return '<button class="who ' + (taken[gst.id] ? 'taken' : '') + '" data-g="' + esc(gst.id) + '">' + (taken[gst.id] ? '<span class="tk">в игре</span>' : '') +
          ctx.ava(gst.id, '54px') + '<span>' + esc(gst.name) + '</span></button>';
      }).join('') + '</div>' +
      '<form class="other" id="other"><input id="oname" placeholder="Меня нет в списке — имя" maxlength="30" autocomplete="off"><button class="btn" type="submit">Войти</button></form>';
  }

  function waitScreen(title, sub) {
    return '<div class="wait">' + ctx.ava(P.key, '96px') + (title ? '<h2>' + esc(title) + '</h2>' : '') +
      (sub ? '<p class="muted">' + esc(sub) + '</p>' : '') + '<div class="lcd">СМОТРИ НА ЭКРАН</div></div>';
  }

  function answerButtons(opts, field, chosen, qid, grid) {
    // opts: array of strings or {label, value}
    return '<div class="answers ' + (grid ? 'grid' : '') + '">' + opts.map(function (o, i) {
      var label = typeof o === 'string' ? o : o.label, value = typeof o === 'string' ? o : o.value;
      var cls = chosen === undefined ? '' : (chosen === value ? 'sel' : 'fade');
      return '<button class="ans ' + cls + '" style="--oc:' + OPTC[i % OPTC.length] + ';animation-delay:' + (i * 0.05) + 's" data-f="' + field + '" data-q="' + esc(qid) + '" data-v="' + esc(value) + '"><span class="ol">' + LET[i] + '</span><span>' + esc(label) + '</span></button>';
    }).join('') + '</div>';
  }

  function askScreen(v) {
    var s = step(v.cur.ref), qid = s.id || ('q' + v.cur.ref);
    var mine = merge(v.mine, P.local[qid]);
    var po = v.predictOptions || [];
    var hasPred = po.length > 0;
    var editing = P.edit[qid];
    var phase;
    if (hasPred && (mine.predict === undefined || editing === 'predict')) phase = 'predict';
    else if (mine.self === undefined || editing === 'self') phase = 'self';
    else phase = 'done';
    P.phase = phase;
    var dots = hasPred ? '<span class="stepdots"><i class="' + (phase === 'predict' ? 'on' : '') + '"></i><i class="' + (phase === 'self' ? 'on' : '') + '"></i></span>' : '';
    var head = '<div class="qk"><span class="chip">' + esc(s.kicker || 'Вопрос') + '</span>' + dots + '</div>';
    if (phase === 'predict') {
      return head + '<div class="qlabel">ШАГ 1 · УГАДАЙ ОТВЕТ КОМПАНИИ</div><h1 class="qtext">' + esc(s.predict.text || '') + '</h1>' +
        answerButtons(po, 'predict', editing ? mine.predict : undefined, qid, po.length === 4);
    }
    if (phase === 'self') {
      return head + '<div class="qlabel">' + (hasPred ? 'ШАГ 2 · ' : '') + 'А ТЕПЕРЬ ЧЕСТНО ПРО СЕБЯ</div><h1 class="qtext">' + esc(g(s.text)) + '</h1>' +
        answerButtons(s.options || [], 'self', editing ? mine.self : undefined, qid, false);
    }
    return '<div class="done"><div class="lcd big" style="font-size:22px;padding:12px 14px 10px">ПРИНЯТО!</div><h2>Ждём остальных</h2>' +
      '<div class="mine">' + (hasPred ? '<div><span>Прогноз</span>' + esc(mine.predict) + '</div>' : '') + '<div><span>Про себя</span>' + esc(mine.self) + '</div></div>' +
      '<button class="btn ghost" id="change">Изменить ответ</button></div>';
  }

  function revealScreen(v) {
    var s = step(v.cur.ref), r = v.results, qid = r.qid;
    var mine = merge(v.mine, P.local[qid]);
    if (!s.predict) return waitScreen('Результаты на экране', mine.self ? 'Твой ответ: ' + mine.self : '');
    var won = r.winners.indexOf(P.key) >= 0;
    if (won) return '<div class="res win"><div class="big">+100</div><h2>' + esc(g('Ты {угадал|угадала}!')) + '</h2><p>Правильный ответ: ' + esc(r.correct.join(', ')) + '</p></div>';
    return '<div class="res lose"><div class="big">0</div><h2>Мимо!</h2><p>Правильно: ' + esc(r.correct.join(', ') || '—') + '</p>' +
      (mine.predict ? '<p class="muted">Твой прогноз: ' + esc(mine.predict) + '</p>' : '<p class="muted">' + esc(g('Ты не {успел|успела} ответить')) + '</p>') + '</div>';
  }

  function worldScreen(v) {
    var s = step(v.cur.ref), sid = s.id || ('c' + v.cur.ref);
    var mine = P.local[sid] !== undefined ? P.local[sid] : v.mine;
    var couples = C().couples || [];
    P.phase = (mine !== undefined && mine !== null && !P.edit[sid]) ? 'done' : 'pick';
    if (mine !== undefined && mine !== null && !P.edit[sid]) {
      var cp = ctx.couples[mine] || {};
      return '<div class="done"><div class="lcd" style="font-size:20px;padding:12px 14px 10px">ПРИНЯТО!</div><h2>Твоя версия: ' + esc(cp.name || mine) + '</h2>' +
        '<p class="muted">Смотри на экран и ищи подсказки</p><button class="btn ghost" id="change">Передумать</button></div>';
    }
    return '<div class="qk"><span class="chip">' + esc(s.kicker || 'Узнай своего ребёнка') + '</span></div>' +
      '<div class="qlabel">ДЕТСТВО НЕИЗВЕСТНОЙ СЕМЬИ</div><h1 class="qtext">' + esc(s.phoneQuestion || 'Чьё это детство?') + '</h1>' +
      answerButtons(couples.map(function (c) { return { label: c.name, value: c.id }; }), 'couple', mine || undefined, sid, couples.length > 4);
  }

  function coupleRevealScreen(v) {
    var s = step(v.cur.ref), cr = v.couple, cp = ctx.couples[s.couple] || {};
    var mine = v.mine;
    var isUs = (cp.members || []).indexOf(P.key) >= 0;
    if (isUs && s.portrait) {
      // the "parents" get their possible future on their own phones
      return '<div class="pcard"><div class="polaroid"><div class="tape"></div>' +
        '<img src="' + L.media(s.portrait) + '" alt="" onerror="this.closest(\'.pcard\').classList.add(\'noimg\')"><div class="cap"></div></div>' +
        '<h2>' + esc(s.portraitTitle || 'Знакомьтесь, ваше возможное будущее!') + '</h2>' +
        '<p class="muted">Сделай скриншот на память</p></div>';
    }
    if (cr.winners.indexOf(P.key) >= 0) return '<div class="res win"><div class="big">+100</div><h2>' + esc(isUs ? g('Ты {узнал|узнала} своё детство!') : g('Ты {угадал|угадала}!')) + '</h2><p>Это ' + esc(cp.name) + '</p></div>';
    return '<div class="res lose"><div class="big">0</div><h2>' + (isUs ? 'Это же были вы!' : 'Мимо!') + '</h2><p>Это ' + esc(cp.name) + '</p>' +
      (mine ? '<p class="muted">Твоя версия: ' + esc((ctx.couples[mine] || {}).name || mine) + '</p>' : '') + '</div>';
  }

  function placeScreen(v, title) {
    var sc = v.scores || {}, me = sc[P.key] || 0;
    var better = 0; Object.keys(sc).forEach(function (k) { if (sc[k] > me) better++; });
    return '<div class="wait">' + ctx.ava(P.key, '96px') + '<h2>' + esc(title) + '</h2><div class="lcd">' + (better + 1) + ' МЕСТО · ' + me + '</div>' +
      '<p class="muted">из ' + Object.keys(sc).length + ' игроков</p></div>';
  }

  function personScreen(v) {
    var s = step(v.cur.ref), it = (s.items || [])[v.cur.idx] || {};
    var mineGuest = ctx.guestOf(P.key);
    if (mineGuest && it.guest === mineGuest.id) {
      return '<div class="card"><div class="eyebrow">' + esc(it.eyebrow || s.title || '') + '</div><h2>' + esc(mineGuest.name) + '</h2><p>' + esc(it.text || '').replace(/\n/g, '<br>') + '</p></div>' +
        '<p class="muted" style="text-align:center;margin-top:16px">Это про тебя. Сделай скриншот на память</p>';
    }
    var name = it.name || (ctx.guests[it.guest] || {}).name || '';
    return waitScreen(name ? 'Сейчас про ' + name : '', '');
  }

  function screen(v) {
    var k = v.cur.kind, s = step(v.cur.ref);
    switch (k) {
      case 'lobby': return '<div class="wait">' + ctx.ava(P.key, '110px') + '<h2>' + esc(g('Ты в игре!')) + '</h2><p class="muted">Ждём остальных: ' + v.players.length + ' из ' + Math.max(C().guests.length, v.players.length) + '</p><div class="lcd">СКОРО НАЧНЁМ</div></div>';
      case 'title': return waitScreen(s.title || '', s.kicker || '');
      case 'ask': return askScreen(v);
      case 'reveal': return revealScreen(v);
      case 'story':
        var st = [].concat(s.story || [])[v.cur.idx || 0] || {};
        var myId = (ctx.guestOf(P.key) || {}).id || P.key;
        if ([].concat(st.by || []).indexOf(myId) >= 0) return waitScreen('Это и твоё!', g('Ты тоже это {прислал|прислала} — расскажи свою историю'));
        return waitScreen('Сейчас будет история', '');
      case 'world': return worldScreen(v);
      case 'couple_reveal': return coupleRevealScreen(v);
      case 'leaderboard': return placeScreen(v, s.title || 'Таблица');
      case 'stats': return waitScreen(s.title || 'Наше детство в цифрах', '');
      case 'matches': return waitScreen(s.title || 'Что вы прислали, не сговариваясь', '');
      case 'person': return personScreen(v);
      case 'end': return placeScreen(v, 'Спасибо за игру!');
      default: return waitScreen(s.title || '', '');
    }
  }

  function merge(a, b) { var o = {}, k; for (k in (a || {})) o[k] = a[k]; for (k in (b || {})) o[k] = b[k]; return o; }

  function paint(html, key) {
    if (html === P.html) return;              // nothing changed on this phone
    app.classList.toggle('noanim', key === P.akey);  // same screen -> no entrance animation
    P.html = html; P.akey = key;
    app.innerHTML = html;
  }
  function render() {
    var v = P.view; if (!v) return;
    ctx.setPlayers(v.players);
    if (v.scores && P.key) P.score = v.scores[P.key] || 0;
    if (!P.key || !v.me) {
      if (P.typing) return;
      $('bar').hidden = true; P.barHtml = null;
      paint(joinScreen(), 'join');
      return;
    }
    bar();
    P.phase = '';
    var html = screen(v);
    paint(html, v.session + ':' + v.step + ':' + P.phase);
  }

  // ------------------------------------------------------------ actions
  app.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button') : null;
    if (!b) return;
    if (b.classList.contains('who')) return pickGuest(b.getAttribute('data-g'), b.classList.contains('taken'));
    if (b.id === 'change') {
      var v = P.view, s = step(v.cur.ref);
      if (v.cur.kind === 'world') P.edit[s.id || ('c' + v.cur.ref)] = true;
      else P.edit[s.id || ('q' + v.cur.ref)] = (v.predictOptions || []).length ? 'predict' : 'self';
      render(); return;
    }
    if (b.classList.contains('ans')) {
      var f = b.getAttribute('data-f'), q = b.getAttribute('data-q'), val = b.getAttribute('data-v');
      answer(q, f, val, b);
    }
  });
  app.addEventListener('submit', function (e) {
    if (e.target.id !== 'other') return;
    e.preventDefault();
    var name = $('oname').value.trim();
    if (!name) return;
    P.typing = false;
    join({ name: name });
  });
  app.addEventListener('focusin', function (e) { if (e.target.id === 'oname') P.typing = true; });
  app.addEventListener('focusout', function (e) { if (e.target.id === 'oname' && !e.target.value) P.typing = false; });

  function pickGuest(id, taken) {
    var gst = ctx.guests[id];
    if (taken && !confirm((gst ? gst.name : 'Этот игрок') + ' уже в игре. Это точно ты? (например, зашёл с другого телефона)')) return;
    join({ guest: id });
  }
  function join(body) {
    post('/api/join', body).then(function (r) {
      if (!r.key) { toast(r.error || 'Не получилось войти'); return; }
      P.key = r.key; store(LS, r.key); buzz();
      P.v = 0; restart();
    }).catch(function () { toast('Нет связи с игрой'); });
  }
  function answer(qid, field, value, btn) {
    btn.parentNode.querySelectorAll('.ans').forEach(function (x) { x.classList.add('fade'); x.disabled = true; });
    btn.classList.remove('fade'); btn.classList.add('sel');
    var body = { key: P.key, qid: qid, field: field === 'couple' ? 'couple' : field, value: value };
    post('/api/answer', body).then(function (r) {
      if (r.ok) {
        buzz();
        if (field === 'couple') { P.local[qid] = value; delete P.edit[qid]; }
        else {
          P.local[qid] = P.local[qid] || {}; P.local[qid][field] = value;
          var e = P.edit[qid];
          if (e === 'predict') P.edit[qid] = 'self';
          else delete P.edit[qid];
        }
        render();
      } else if (r.error === 'unknown_player') {
        store(LS, null); P.key = null; P.html = null; render();
      } else {
        toast(r.error === 'closed' ? 'Вопрос уже закрыт' : 'Не получилось — попробуй ещё раз');
        P.html = null; render();
      }
    }).catch(function () { toast('Нет связи — попробуй ещё раз'); P.html = null; render(); });
  }

  // ------------------------------------------------------------ sync
  var ctrl = null;
  function restart() { if (ctrl) { try { ctrl.abort(); } catch (e) {} } }
  function loadContent() {
    return fetch('/content.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (c) { ctx.setContent(c); });
  }
  function poll() {
    ctrl = window.AbortController ? new AbortController() : null;
    var url = '/api/state?role=phone&since=' + P.v + '&wait=25' + (P.key ? '&key=' + encodeURIComponent(P.key) : '');
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 32000);
    fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { return r.json(); })
      .then(function (v) {
        clearTimeout(timer);
        $('offline').hidden = true;
        var p = Promise.resolve();
        if (v.cv !== P.cv) { P.cv = v.cv; p = loadContent(); }
        return p.then(function () {
          if (P.view && v.session !== P.view.session) { P.local = {}; P.edit = {}; }
          var stepChanged = !P.view || P.view.step !== v.step;
          if (stepChanged) { P.edit = {}; if (v.cur.kind === 'ask' || v.cur.kind === 'world') buzz(); }
          if (P.key && v.me === null && P.view) { store(LS, null); P.key = null; }
          var changed = v.v !== P.v || !P.view;
          P.v = v.v; P.view = v;
          if (changed) render();
          if (stepChanged) window.scrollTo(0, 0);
        });
      })
      .then(function () { setTimeout(poll, 20); })
      .catch(function (err) {
        clearTimeout(timer);
        if (err && err.name === 'AbortError') { setTimeout(poll, 20); return; }
        $('offline').hidden = false;
        setTimeout(poll, 1500);
      });
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { P.v = 0; restart(); } });

  loadContent().then(poll).catch(function () { $('offline').hidden = false; setTimeout(function () { location.reload(); }, 2000); });
})();
