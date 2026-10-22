/* Big screen controller */
(function () {
  'use strict';
  var L = window.LIB, esc = L.esc, ctx = new L.Ctx();
  var OPTC = L.OPT_COLORS, LET = L.LETTERS;
  var S = { v: 0, cv: null, session: null, view: null, key: null, info: null, seenSlots: {}, ansSeen: {}, busy: false };
  var stage = $('stage');
  var U = function (x) { return 'calc(var(--u)*' + x + ')'; };

  function $(id) { return document.getElementById(id); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function nl2br(s) { return esc(s).replace(/\n/g, '<br>'); }
  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json(); });
  }
  function control(action, extra) {
    var b = { action: action };
    for (var k in (extra || {})) b[k] = extra[k];
    return post('/api/control', b).then(function (r) { if (r.error) toast(r.error); return r; })
      .catch(function () { toast('Нет связи с игрой — проверь, что окно Терминала открыто'); });
  }
  function toast(msg, ms) {
    var t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(t._t); t._t = setTimeout(function () { t.hidden = true; }, ms || 4500);
  }
  function C() { return ctx.content || { guests: [], couples: [], steps: [] }; }
  function step(ref) { return C().steps[ref] || {}; }
  function hostText(s) { return s.hostText || (s.predict && s.predict.text) || L.gtext(s.text); }
  function titleHtml(t) {
    var parts = String(t || '').trim().split(/\s+/);
    if (parts.length < 2) return esc(t);
    var last = parts.pop();
    return esc(parts.join(' ')) + '<br><span>' + esc(last) + '</span>';
  }
  function polaroid(src, cap, extraCls) {
    return '<div class="polaroid ' + (extraCls || '') + '"><div class="tape"></div><img src="' + L.media(src) + '" alt="">' +
      '<div class="cap">' + esc(cap || '') + '</div></div>';
  }
  // keep hyphenated words ("по-разному") on one line
  function hx(s) { return esc(s).replace(/([^\s<>]+-[^\s<>]+)/g, '<span class="nw">$1</span>'); }
  // set polaroid aspect ratio from the real photo so nothing gets cut badly
  function fitPhotos() {
    stage.querySelectorAll('.portrait .polaroid img').forEach(function (img) {
      var miss = function () { var p = img.closest('.polaroid'); if (p) p.outerHTML = '<div class="baby-ph">?</div>'; };
      if (img.complete && !img.naturalWidth) miss(); else img.addEventListener('error', miss);
    });
    stage.querySelectorAll('.polaroid img').forEach(function (img) {
      var apply = function () {
        if (!img.naturalWidth) return;
        var ar = Math.max(.62, Math.min(1.45, img.naturalWidth / img.naturalHeight));
        img.parentNode.style.setProperty('--ar', ar.toFixed(3));
      };
      if (img.complete) apply(); else img.addEventListener('load', apply);
    });
  }

  // ------------------------------------------------------------ content
  function loadContent() {
    return fetch('/content.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (c) {
      ctx.setContent(c); preload(c);
    });
  }
  function preload(c) {
    var urls = [];
    (c.guests || []).forEach(function (g) { if (g.photo) urls.push(g.photo); if (g.avatar) urls.push(g.avatar); });
    (c.steps || []).forEach(function (s) {
      if (s.image) urls.push(s.image);
      if (s.portrait) urls.push(s.portrait);
      [].concat(s.story || []).forEach(function (st) { if (st && st.photo) urls.push(st.photo); (st && st.photos || []).forEach(function (p) { urls.push(p); }); });
      (s.items || []).forEach(function (it) { if (it.img) urls.push(it.img); if (it.photo) urls.push(it.photo); });
    });
    urls.forEach(function (u) { var i = new Image(); i.src = L.media(u); });
  }
  function loadInfo() {
    return fetch('/api/info', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (i) {
      var changed = !S.info || S.info.url !== i.url;
      S.info = i;
      return changed;
    }).catch(function () { return false; });
  }
  function drawQR(el, url) {
    if (!el || !url) return;
    var q = qrcode(0, 'M'); q.addData(url); q.make();
    el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }

  // ------------------------------------------------------------ pieces
  function optHtml(o, i) {
    return '<div class="opt" style="--oc:' + OPTC[i % OPTC.length] + ';animation-delay:' + (0.15 + i * 0.08) + 's"><span class="ol">' + LET[i] + '</span><span class="ot">' + esc(o) + '</span></div>';
  }
  function answeredHtml(v) {
    var a = {}; (v.answered || []).forEach(function (k) { a[k] = 1; });
    var avs = v.players.map(function (p) {
      var isNew = a[p.key] && !S.ansSeen[p.key];
      if (a[p.key]) S.ansSeen[p.key] = 1;
      return '<div class="avw ' + (a[p.key] ? 'yes' : '') + (isNew ? ' pop' : '') + '">' + ctx.ava(p.key, U(3.6), a[p.key] ? '' : 'dim') + '</div>';
    }).join('');
    return '<div class="ac"><span class="pixel">' + (v.answered || []).length + '/' + v.players.length + '</span>ответили</div><div class="avs">' + avs + '</div>';
  }
  function lobbyPlayers(v) {
    var c = C(), joined = {}, n = 0, html = '';
    v.players.forEach(function (p) { joined[p.guest || p.key] = p; });
    var slot = function (key, name, on) {
      var isNew = on && !S.seenSlots[key];
      if (on) { S.seenSlots[key] = 1; n++; }
      return '<div class="slot ' + (on ? '' : 'off') + (isNew ? ' new' : '') + '">' + ctx.ava(key, U(3.8)) + '<div class="nm">' + esc(name) + '</div></div>';
    };
    (c.guests || []).forEach(function (g) { html += slot(g.id, g.name, !!joined[g.id]); });
    v.players.forEach(function (p) { if (!(p.guest && ctx.guests[p.guest])) html += slot(p.key, p.name, true); });
    var total = Math.max((c.guests || []).length, n);
    return '<div class="count"><span class="pixel">' + n + '/' + total + '</span>в игре</div><div class="plist">' + html + '</div>';
  }
  function winnerChips(keys) {
    return '<div class="wchips">' + keys.map(function (k, i) {
      return '<span class="wchip" style="animation-delay:' + (0.6 + i * 0.07) + 's">' + ctx.ava(k, U(2.6)) + esc(ctx.name(k)) + '</span>';
    }).join('') + '</div>';
  }
  function barsHtml(r) {
    var max = 0; r.options.forEach(function (o) { max = Math.max(max, r.counts[o] || 0); });
    return '<div class="bars">' + r.options.map(function (o, i) {
      var c = r.counts[o] || 0, win = max > 0 && c === max;
      var avs = (r.voters[o] || []).map(function (k, j) { return ctx.ava(k, U(3.4), '', 'animation:pop .5s ' + (0.6 + j * 0.06) + 's both'); }).join('');
      return '<div class="bar ' + (win ? 'win' : '') + '" style="--oc:' + OPTC[i % OPTC.length] + '"><div class="bl"><span class="ol">' + LET[i] + '</span>' + esc(o) + '</div>' +
        '<div class="bw"><div class="track"><div class="fill" data-w="' + (r.total ? (c / r.total * 100) : 0) + '"></div><span class="num">' + c + '</span></div>' +
        '<div class="bv">' + (r.manual ? '' : avs) + '</div></div></div>';
    }).join('') + '</div>';
  }
  function predictCard(r) {
    return '<div class="predict-card"><h3>Прогноз компании</h3>' + r.predictOptions.map(function (o, i) {
      return '<div class="pc-row ' + (r.correct.indexOf(o) >= 0 ? 'ok' : '') + '" style="--oc:' + OPTC[i % OPTC.length] + '"><span class="ol">' + LET[i] + '</span><span class="pt">' + esc(o) + '</span><span class="pn">' + (r.predictCounts[o] || 0) + '</span></div>';
    }).join('') +
      '<div class="winners">' + (r.winners.length ? '<div class="wl">Угадали<b>+100</b></div>' + winnerChips(r.winners) : '<div class="wl">Никто не угадал!</div>') + '</div></div>';
  }
  var NOTE_COLORS = ['#FFE27A', '#FFC2DA', '#BFE0FF', '#C6EFC9', '#E0D2FF', '#FFD0AE'];
  function itemHtml(it, i) {
    var rot = ((L.hash((it.text || '') + (it.img || '') + i) % 9) - 4) * 0.8;
    var st = '--rot:' + rot.toFixed(1) + 'deg;animation-delay:' + (0.1 + i * 0.12) + 's;';
    if (it.img) {
      return '<div class="it photo ' + (it.text ? '' : 'nocap') + (it.fit === 'cover' ? ' cover' : '') + '" style="' + st + '"><img src="' + L.media(it.img) + '" alt="">' + (it.text ? '<div class="cap">' + esc(it.text) + '</div>' : '') + '</div>';
    }
    return '<div class="it text" style="' + st + '--c:' + NOTE_COLORS[i % NOTE_COLORS.length] + '">' + esc(it.text) + '</div>';
  }
  function tetro() {
    // a few falling Brick Game blocks
    var cells = [[0, 0, 'var(--yellow)'], [1, 0, 'var(--yellow)'], [2, 0, 'var(--yellow)'], [1, 1, 'var(--yellow)'],
      [4, 1, 'var(--blue)'], [4, 2, 'var(--blue)'], [4, 3, 'var(--blue)'], [5, 3, 'var(--blue)'],
      [1, 3, 'var(--red)'], [2, 3, 'var(--red)'], [2, 2, 'var(--red)'], [3, 2, 'var(--red)']];
    return '<svg class="tetro" viewBox="0 0 60 40" aria-hidden="true">' + cells.map(function (c, i) {
      return '<rect x="' + (c[0] * 10 + .6) + '" y="' + (c[1] * 10 + .6) + '" width="8.8" height="8.8" rx="1" fill="' + c[2] + '" stroke="rgba(30,34,64,.35)" stroke-width=".8" style="animation-delay:' + (0.3 + i * 0.05) + 's"/>';
    }).join('') + '</svg>';
  }

  // ------------------------------------------------------------ screens
  var SCREENS = {
    lobby: {
      html: function (v) {
        var c = C(), url = S.info ? S.info.url.replace(/\/$/, '') : '…';
        var wifi = c.wifi ? '<div><b>1</b><span>Подключись к Wi-Fi «' + esc(c.wifi) + '»' + (c.wifiPassword ? ', пароль <span class="pixel" style="font-size:.7em">' + esc(c.wifiPassword) + '</span>' : '') + '</span></div>'
          : '<div><b>1</b>Подключись к Wi-Fi дома</div>';
        return '<div class="lobby"><div>' +
          '<span class="chip red">' + esc(c.kicker || 'ДОБРО ПОЖАЛОВАТЬ') + '</span>' +
          '<h1 class="mega">' + titleHtml(c.title || 'Life is beautiful') + '</h1>' +
          '<div class="sub">' + esc(c.subtitle || '') + '</div>' +
          '<div class="howto">' + wifi + '<div><b>2</b>Наведи камеру телефона на QR-код</div><div><b>3</b>Выбери своё имя — и ты в игре</div></div>' +
          '</div><div class="qrcard"><div class="tape"></div><div id="qr"></div><div class="url">' + esc(url) + '</div></div></div>' +
          '<div class="lobby-players" id="lp">' + lobbyPlayers(v) + '</div>';
      },
      after: function () { if (S.info) drawQR($('qr'), S.info.url); },
      update: function (v) { $('lp').innerHTML = lobbyPlayers(v); }
    },

    title: {
      html: function (v) {
        var s = step(v.cur.ref);
        return '<div class="title-wrap">' + (s.kicker ? '<div><span class="chip big red">' + esc(s.kicker) + '</span></div>' : '') +
          '<h1 class="huge">' + hx(s.title) + '</h1>' + (s.text ? '<p class="lead">' + nl2br(s.text) + '</p>' : '') + tetro() + '</div>';
      }
    },

    ask: {
      html: function (v) {
        var s = step(v.cur.ref), po = v.predictOptions || [], opts = po.length ? po : (s.options || []);
        return '<div class="q"><div class="q-head"><span class="chip">' + esc(s.kicker || 'Вопрос') + '</span></div>' +
          '<div class="q-body"><div class="q-main"><h1 class="q-text">' + hx(hostText(s)) + '</h1>' +
          '<div class="opts n' + opts.length + '">' + opts.map(optHtml).join('') + '</div>' +
          '<p class="hint">' + (po.length ? 'На телефоне: <b>1</b> угадай ответ компании → <b>2</b> честно ответь про себя' : 'Отвечайте на телефонах') + '</p></div>' +
          (s.image ? polaroid(s.image, s.imageCaption, 'q-img') : '') +
          '</div></div><div class="answered" id="ans">' + answeredHtml(v) + '</div>';
      },
      after: fitPhotos,
      update: function (v) { $('ans').innerHTML = answeredHtml(v); }
    },

    reveal: {
      html: function (v) {
        var s = step(v.cur.ref), r = v.results, pred = s.predict, kind = pred && (pred.kind || 'count');
        var left = '';
        if (kind === 'count' || kind === 'half') {
          var on = {}; (r.voters[r.target] || []).forEach(function (k) { on[k] = 1; });
          var lbl = pred.resultLabel || (s.stat && s.stat.label) || ('ответили «' + r.target + '»');
          left = '<div class="big-num"><div class="lcd"><span id="cnt" data-n="' + r.targetCount + '">0</span><small>/' + r.total + '</small></div><div class="lbl">' + esc(lbl) + '</div></div>';
          if (r.manual) {
            left += '<p class="manual">Посчитали вручную</p>';
          } else {
            var resp = []; r.options.forEach(function (o) { resp = resp.concat(r.voters[o] || []); });
            var order = v.players.map(function (p) { return p.key; }).filter(function (k) { return resp.indexOf(k) >= 0; });
            var j = 0;
            left += '<div class="facegrid">' + order.map(function (k) {
              var lit = !!on[k];
              var d = lit ? 'animation-delay:' + (0.5 + (j++) * 0.12) + 's' : '';
              return '<div class="face ' + (lit ? 'on' : 'off') + '">' + ctx.ava(k, U(4.6), '', d) + '<div class="nm">' + esc(ctx.name(k)) + '</div></div>';
            }).join('') + '</div>';
          }
        } else {
          left = barsHtml(r);
        }
        return '<div class="rv"><div class="q-head"><span class="chip">' + esc(s.kicker || '') + '</span></div>' +
          '<h2 class="rv-q">' + hx(hostText(s)) + '</h2>' +
          '<div class="rv-body ' + (pred ? '' : 'solo') + '"><div>' + left + '</div>' + (pred ? predictCard(r) : '') + '</div></div>';
      },
      after: function (v, quiet) {
        var el = $('cnt');
        if (el && quiet) { el.textContent = el.getAttribute('data-n'); el = null; }
        if (el) {
          var n = +el.getAttribute('data-n'), i = 0;
          var t = setInterval(function () { el.textContent = Math.min(i, n); if (i++ >= n) clearInterval(t); }, Math.max(60, 900 / Math.max(n, 1)));
        }
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            stage.querySelectorAll('.fill').forEach(function (f) { f.style.width = Math.max(+f.getAttribute('data-w'), 0) + '%'; });
          });
        });
      }
    },

    story: {
      html: function (v) {
        var s = step(v.cur.ref), arr = [].concat(s.story || []), st = arr[v.cur.idx || 0] || {};
        if (st.photos && st.photos.length > 1) return multiStory(s, st);
        if (st.photos && st.photos.length === 1) { st = Object.assign({}, st, { photo: st.photos[0], by: [].concat(st.by || [])[0] }); }
        if (Array.isArray(st.by)) st = Object.assign({}, st, { by: st.by[0] });
        var by = st.by, name = by ? ctx.name(by) : '', g = by && ctx.guests[by] ? ctx.guests[by].g : undefined;
        var verb = L.gtext('{прислал|прислала}', g);
        var pic = st.photo ? polaroid(st.photo, st.caption) : '<div class="note">' + nl2br(st.text || '') + '</div>';
        var head = st.title ? esc(st.title) : (by ? (st.photo ? 'А эту фотографию нам ' : 'А это воспоминание нам ') + verb + ' <span>' + esc(name) + '</span>!' : 'А вот как это было');
        return '<div class="story">' + pic + '<div class="story-side"><div><span class="chip">' + esc(s.kicker || '') + '</span></div>' +
          '<h2>' + head + '</h2>' + (st.photo && st.text ? '<p class="lead">' + nl2br(st.text) + '</p>' : '') +
          (by ? '<div class="teller">' + ctx.ava(by, U(5)) + '<span>' + esc(st.ask || (name + ', расскажи историю!')) + '</span></div>' : '') + '</div></div>';
      },
      after: fitPhotos
    },

    matches: {
      html: function (v) {
        var s = step(v.cur.ref), items = s.items || [];
        var cols = items.length <= 4 ? Math.max(items.length, 1) : items.length <= 6 ? 3 : 4;
        return '<div class="mt"><div><span class="chip red">' + esc(s.kicker || 'Наше детство в картинках') + '</span></div>' +
          '<h1>' + hx(s.title || 'Что вы прислали, не сговариваясь') + '</h1>' +
          '<div class="mt-grid" style="--cols:' + cols + '">' + items.map(function (it, i) {
            var by = [].concat(it.by || []);
            return '<div class="mt-card" style="--rot:' + (((L.hash(it.label || '') + i) % 5) - 2) + 'deg;animation-delay:' + (0.15 + i * 0.12) + 's">' +
              '<div class="mt-img"><img src="' + L.media(it.img) + '" alt=""><span class="mt-x">×' + by.length + '</span></div>' +
              '<div class="mt-l">' + esc(it.label || '') + '</div>' +
              '<div class="mt-avs">' + by.map(function (k) { return ctx.ava(k, U(2.6)); }).join('') + '</div></div>';
          }).join('') + '</div></div>';
      }
    },

    world: {
      html: function (v) {
        var s = step(v.cur.ref), items = s.items || [];
        var cols = items.length <= 4 ? Math.max(items.length, 1) : items.length <= 6 ? 3 : 4;
        return '<div class="world"><div class="world-head"><div><span class="chip">' + esc(s.kicker || 'Узнай своего ребёнка') + '</span>' +
          '<h1 style="margin-top:.45em">' + esc(s.title || 'Детство неизвестной семьи') + '</h1></div>' +
          '<p>' + esc(s.prompt || 'Чьё это детство? Голосуйте с телефонов. Пары — узнаёте себя?') + '</p></div>' +
          '<div class="board" style="--cols:' + cols + '">' + items.map(itemHtml).join('') + '</div></div>' +
          '<div class="answered" id="ans">' + answeredHtml(v) + '</div>';
      },
      update: function (v) { $('ans').innerHTML = answeredHtml(v); }
    },

    couple_reveal: {
      html: function (v) {
        var s = step(v.cur.ref), cp = ctx.couples[s.couple] || { name: '?', members: [] }, cr = v.couple;
        var portrait = s.portrait ? polaroid(s.portrait, s.portraitCaption, 'pp') : '<div class="baby-ph">?</div>';
        var items = (s.revealItems || s.items || []).map(function (it, i) {
          return '<div class="mi" style="animation-delay:' + (0.5 + i * 0.08) + 's">' + (it.img ? '<img src="' + L.media(it.img) + '" alt="">' : '') +
            '<span>' + esc(it.text || '') + '</span>' + (it.from ? '<span class="who">' + ctx.ava(it.from, U(2.6)) + esc(ctx.name(it.from)) + '</span>' : '') + '</div>';
        }).join('');
        return '<div class="cr"><div class="portrait">' + portrait + '<div class="ptitle">' + esc(s.portraitTitle || 'Знакомьтесь, ваше возможное будущее!') + '</div></div>' +
          '<div class="cr-side"><div><span class="chip red">Это детство…</span></div><h1>' + esc(cp.name) + '</h1>' +
          '<div class="mini-board">' + items + '</div>' +
          '<div class="guessed"><span class="pixel">' + cr.winners.length + '/' + cr.total + '</span>угадали' + (cr.winners.length ? winnerChips(cr.winners) : '') + '</div>' +
          (s.caption ? '<p class="fine">' + esc(s.caption) + '</p>' : '') + '</div></div>';
      },
      after: fitPhotos
    },

    leaderboard: {
      html: function (v) {
        var s = step(v.cur.ref), sc = v.scores || {};
        var rows = v.players.map(function (p) { return { k: p.key, s: sc[p.key] || 0 }; })
          .sort(function (a, b) { return b.s - a.s || ctx.name(a.k).localeCompare(ctx.name(b.k), 'ru'); });
        var rank = 0, prev = null;
        var html = rows.map(function (r, i) {
          if (r.s !== prev) { rank = i + 1; prev = r.s; }
          return '<li class="lb-row ' + (rank <= 3 && r.s > 0 ? 'p' + rank : '') + '" style="animation-delay:' + ((rows.length - i) * 0.07) + 's"><span class="rk">' + rank + '</span>' +
            ctx.ava(r.k, U(3.4)) + '<span>' + esc(ctx.name(r.k)) + '</span><span class="sc">' + r.s + '</span></li>';
        }).join('');
        return '<div class="lb"><div><span class="chip">' + esc(s.kicker || '') + '</span></div><h1>' + esc(s.title || 'Таблица') + '</h1>' +
          '<ol class="lb-list" style="--rows:' + Math.max(1, Math.ceil(rows.length / 2)) + '">' + html + '</ol></div>';
      }
    },

    stats: {
      html: function (v) {
        var s = step(v.cur.ref), items = (v.stats || []).slice();
        if (s.together !== false) items.push({ label: s.togetherLabel || 'оказались вместе сегодня', count: v.together.count, total: v.together.total, together: true });
        var upto = v.cur.upto, n = items.length;
        var cols = n <= 4 ? Math.max(n, 1) : n <= 6 ? 3 : 4;
        var cards = items.map(function (it, i) {
          var hide = i > upto ? ' style="visibility:hidden"' : '';
          return '<div class="sc-card ' + (it.together ? 'together ' : '') + (i === upto ? 'new' : '') + '"' + hide + '><div class="lcd">' + it.count + '<small>/' + it.total + '</small></div><div class="sl">' + esc(it.label) + '</div></div>';
        }).join('');
        return '<div class="st"><div><span class="chip red">' + esc(s.kicker || 'LIFE IS BEAUTIFUL · WHEN WE WERE KIDS') + '</span></div>' +
          '<h1>' + hx(s.title || '') + '</h1><div class="st-grid" style="--cols:' + cols + '">' + cards + '</div></div>';
      }
    },

    person: {
      html: function (v) {
        var s = step(v.cur.ref), it = (s.items || [])[v.cur.idx] || {}, g = ctx.guests[it.guest] || {};
        var name = it.name || g.name || '', photo = it.photo || g.photo;
        var pic = photo ? polaroid(photo, it.caption) : '<div class="bigava">' + ctx.ava(it.guest || name, U(30)) + '</div>';
        var side = '<div class="pside"><div class="eyebrow">' + esc(it.eyebrow || s.title || '') + '</div>' +
          '<h1>' + esc(name) + '</h1><p class="ptext">' + nl2br(it.text || '') + '</p></div>';
        var gal = (it.gallery || []).map(function (x) { return typeof x === 'string' ? x : x.src; });
        var layout = FORCE_LAYOUT || it.layout || s.layout || 'classic';
        if (gal.length && layout === 'wall') return personWall(pic, side, gal);
        if (gal.length && layout === 'scrap') return personScrap(pic, side, gal);
        if (gal.length && layout === 'film') return personFilm(pic, side, gal);
        return '<div class="person">' + pic + side + '</div>';
      },
      after: fitPhotos
    },

    end: {
      html: function (v) {
        var s = step(v.cur.ref);
        return '<div class="end"><h1>' + titleHtml(s.title || C().title) + '</h1>' + (s.text ? '<p class="lead">' + nl2br(s.text) + '</p>' : '') +
          '<div class="all">' + v.players.map(function (p, i) { return ctx.ava(p.key, U(5.4), '', 'animation-delay:' + (0.4 + i * 0.08) + 's'); }).join('') + '</div></div>';
      }
    },

    slide: {
      html: function (v) {
        var s = step(v.cur.ref);
        return '<div class="slide"><div class="title-wrap">' + (s.kicker ? '<div><span class="chip big">' + esc(s.kicker) + '</span></div>' : '') +
          (s.title ? '<h1 class="huge">' + esc(s.title) + '</h1>' : '') + (s.text ? '<p class="lead">' + nl2br(s.text) + '</p>' : '') + '</div>' +
          (s.image ? polaroid(s.image, s.imageCaption) : '') + '</div>';
      },
      after: fitPhotos
    }
  };

  // ---- person card layouts with the person's own pictures
  var FORCE_LAYOUT = (function () { try { return new URLSearchParams(location.search).get('layout'); } catch (e) { return null; } })();
  var WALL_GRIDS = [[5, 3], [6, 4], [8, 4], [8, 5]];
  function personWall(pic, side, gal) {
    var grid = WALL_GRIDS[WALL_GRIDS.length - 1];
    for (var k = 0; k < WALL_GRIDS.length; k++) { if (WALL_GRIDS[k][0] * WALL_GRIDS[k][1] >= gal.length) { grid = WALL_GRIDS[k]; break; } }
    var n = grid[0] * grid[1], tiles = '';
    for (var i = 0; i < n; i++) {
      tiles += '<div class="pw-t" style="animation-delay:' + (0.02 * i).toFixed(2) + 's"><img src="' + L.media(gal[i % gal.length]) + '" alt=""></div>';
    }
    return '<div class="pw-wall" style="grid-template-columns:repeat(' + grid[0] + ',1fr);grid-template-rows:repeat(' + grid[1] + ',1fr)">' + tiles + '</div><div class="person pw">' + pic + '<div class="pw-card paper">' + side + '</div></div>';
  }
  var SCRAP_SLOTS = [[0, 0, -5], [15.5, 2, 3], [31, -1, -2], [54, 1, 4], [69.5, -1, -3], [85.5, 1.5, 5],
    [1.5, 73, 4], [16.5, 76, -3], [32, 74, 2], [54.5, 76, -4], [70, 73.5, 3], [86, 76, -2], [-1, 37, -6], [89, 36, 5]];
  function personScrap(pic, side, gal) {
    var items = gal.slice(0, SCRAP_SLOTS.length).map(function (src, i) {
      var sl = SCRAP_SLOTS[i];
      return '<div class="ps-p" style="left:' + sl[0] + '%;top:' + sl[1] + '%;--rot:' + sl[2] + 'deg;animation-delay:' + (0.3 + i * 0.07).toFixed(2) + 's"><div class="tape"></div><img src="' + L.media(src) + '" alt=""></div>';
    }).join('');
    return '<div class="ps">' + items + '<div class="person ps-center">' + pic + side + '</div></div>';
  }
  function personFilm(pic, side, gal) {
    var frames = gal.map(function (src) { return '<div class="pf-f"><img src="' + L.media(src) + '" alt=""></div>'; }).join('');
    return '<div class="pf"><div class="person pf-top">' + pic + side + '</div>' +
      '<div class="pf-strip"><div class="pf-track" style="--dur:' + Math.max(30, gal.length * 3.2) + 's">' + frames + frames + '</div></div></div>';
  }

  var COUNT_WORDS = { 2: 'двое', 3: 'трое', 4: 'четверо', 5: 'пятеро', 6: 'шестеро', 7: 'семеро' };
  function multiStory(s, st) {
    var photos = st.photos, by = [].concat(st.by || []);
    var n = Math.max(by.length, photos.length);
    var cls = 'n' + Math.min(photos.length, 5);
    var pics = photos.map(function (p, i) {
      var rot = [-4, 3, -2, 4, -3][i % 5];
      return '<div class="polaroid sp" style="--rot:' + rot + 'deg;animation-delay:' + (0.1 + i * 0.15) + 's"><div class="tape"></div><img src="' + L.media(p) + '" alt="">' +
        '<div class="cap">' + (by[i] ? esc(ctx.name(by[i])) : '') + '</div></div>';
    }).join('');
    var head = st.title ? esc(st.title) : 'Это прислали <span>' + (COUNT_WORDS[n] || n) + '</span> — не сговариваясь!';
    var names = by.map(function (k) { return ctx.name(k); });
    var namesTxt = names.length > 1 ? names.slice(0, -1).join(', ') + ' и ' + names[names.length - 1] : names.join('');
    return '<div class="story multi"><div class="spics ' + cls + '">' + pics + '</div><div class="story-side"><div><span class="chip">' + esc(s.kicker || '') + '</span></div>' +
      '<h2>' + head + '</h2>' + (st.text ? '<p class="lead">' + nl2br(st.text) + '</p>' : '') +
      '<div class="teller multi">' + by.map(function (k) { return ctx.ava(k, U(4.4)); }).join('') + '</div>' +
      '<p class="lead" style="font-size:1.2em">' + esc(st.ask || (namesTxt + ' — у кого какая история?')) + '</p></div></div>';
  }

  // ------------------------------------------------------------ render
  function render(v) {
    ctx.setPlayers(v.players);
    var kind = v.cur.kind, scr = SCREENS[kind] || SCREENS.slide;
    var key = v.session + ':' + v.step + ':' + S.cv;
    var same = key === S.key;
    if (same && scr.update) { scr.update(v); chrome(v); return; }
    if (!same) S.ansSeen = {};
    var html = '<section class="screen s-' + kind + '">' + scr.html(v) + '</section>';
    // nothing visible changed -> leave the screen alone (no flicker)
    if (same && html === S.html) { chrome(v); return; }
    S.key = key; S.html = html;
    // a re-draw of the same screen must not replay the entrance animations
    stage.classList.toggle('noanim', same);
    stage.innerHTML = html;
    if (scr.after) scr.after(v, same);
    chrome(v);
  }
  function chrome(v) {
    var label = ('0' + v.step).slice(-2) + ' / ' + ('0' + (v.total - 1)).slice(-2);
    $('where').textContent = label;
    $('ctrl-step').textContent = label;
    if (v.error) toast(v.error, 8000);
  }

  function poll() {
    fetch('/api/state?role=host&since=' + S.v + '&wait=25', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (v) {
        $('conn').className = 'conn';
        var p = Promise.resolve();
        if (v.cv !== S.cv) { S.cv = v.cv; S.key = null; p = loadContent(); }
        if (v.session !== S.session) { S.session = v.session; S.seenSlots = {}; S.key = null; }
        return p.then(function () {
          var changed = v.v !== S.v || !S.view || S.key === null;
          S.v = v.v; S.view = v;
          if (changed) render(v);
        });
      })
      .then(function () { setTimeout(poll, 30); })
      .catch(function () { $('conn').className = 'conn off'; setTimeout(poll, 1500); });
  }

  // ------------------------------------------------------------ actions
  function go(dir) {
    if (S.busy) return;
    S.busy = true;
    control(dir).then(function () { S.busy = false; }, function () { S.busy = false; });
  }
  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
  }
  function toggleJoin(force) {
    var el = $('join');
    var show = force !== undefined ? force : el.hidden;
    if (!show) { el.hidden = true; return; }
    loadInfo().then(function () {
      var url = S.info ? S.info.url : '';
      el.innerHTML = '<div class="join-card"><div class="qr" id="qr2"></div><div><h2>Присоединяйся!</h2>' +
        '<p class="lead" style="margin-bottom:1em">Наведи камеру телефона на QR-код или открой адрес:</p>' +
        '<div class="pixel">' + esc(url.replace(/\/$/, '')) + '</div>' +
        (S.info && S.info.ips && S.info.ips.length > 1 ? '<p class="lead" style="font-size:1em;margin-top:1.4em">Не открывается? Попробуй: ' + S.info.ips.slice(1).map(function (ip) { return esc(ip) + ':' + S.info.port; }).join(', ') + '</p>' : '') +
        '</div></div>';
      drawQR($('qr2'), url);
      el.hidden = false;
    });
  }
  function toggleHelp() { $('help').hidden = !$('help').hidden; }

  function manualEntry(clear) {
    var v = S.view; if (!v) return;
    var cur = v.cur;
    if (cur.kind !== 'ask' && cur.kind !== 'reveal') { toast('Ручной ввод работает на экране вопроса или результата'); return; }
    var s = step(cur.ref), qid = s.id || ('q' + cur.ref);
    if (clear) { control('override', { qid: qid, counts: null }).then(function () { toast('Ручной ввод убран', 2000); }); return; }
    var ov = document.createElement('div');
    ov.className = 'manual-overlay';
    ov.innerHTML = '<form class="manual-card"><h2>Ручной подсчёт</h2><p>Поднимите руки — и впиши, сколько человек ответили каждый вариант.</p>' +
      (s.options || []).map(function (o, i) { return '<label>' + esc(o) + '<input type="number" min="0" max="99" inputmode="numeric" data-o="' + i + '" required></label>'; }).join('') +
      '<div class="row"><button type="button" class="ghost">Отмена</button><button type="submit">Показать результат</button></div></form>';
    document.body.appendChild(ov);
    var form = ov.querySelector('form');
    var close = function () { ov.remove(); };
    ov.querySelector('.ghost').onclick = close;
    ov.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); e.stopPropagation(); });
    form.onsubmit = function (e) {
      e.preventDefault();
      var counts = {};
      form.querySelectorAll('input').forEach(function (inp) { counts[s.options[+inp.getAttribute('data-o')]] = Math.max(0, parseInt(inp.value, 10) || 0); });
      close();
      control('override', { qid: qid, counts: counts }).then(function () { if (cur.kind === 'ask') go('next'); });
    };
    setTimeout(function () { var f = form.querySelector('input'); if (f) f.focus(); }, 50);
  }
  function resetQuestion() {
    var v = S.view; if (!v) return;
    var cur = v.cur, s = step(cur.ref);
    if (['ask', 'reveal', 'world', 'couple_reveal', 'story'].indexOf(cur.kind) < 0) return;
    var id = s.id || ((s.type === 'couple' ? 'c' : 'q') + cur.ref);
    if (confirm('Обнулить все ответы на этот вопрос?')) control('reset_question', { qid: id });
  }
  function gotoStep() {
    var n = prompt('Номер экрана (0 — лобби):', S.view ? S.view.step : 0);
    if (n !== null && n !== '' && !isNaN(+n)) control('goto', { step: +n });
  }

  document.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key, c = e.code;
    if (k === 'ArrowRight' || k === ' ' || k === 'PageDown' || k === 'Enter' || k === 'ArrowDown') { e.preventDefault(); go('next'); }
    else if (k === 'ArrowLeft' || k === 'PageUp' || k === 'Backspace' || k === 'ArrowUp') { e.preventDefault(); go('prev'); }
    else if (c === 'KeyF') toggleFull();
    else if (c === 'KeyJ' || c === 'KeyQ') toggleJoin();
    else if (c === 'KeyH' || k === '?') toggleHelp();
    else if (c === 'KeyM') manualEntry(e.shiftKey);
    else if (c === 'KeyR') resetQuestion();
    else if (c === 'KeyG') gotoStep();
    else if (c === 'KeyN' && e.shiftKey) { if (confirm('Начать игру с нуля? Игроки и все ответы сбросятся, гостям нужно будет заново выбрать имя.')) control('reset_all'); }
    else if (k === 'Escape') { $('join').hidden = true; $('help').hidden = true; }
    wake();
  });
  $('ctrl').addEventListener('click', function (e) {
    var a = e.target.getAttribute && e.target.getAttribute('data-a');
    if (a === 'next' || a === 'prev') go(a);
    else if (a === 'join') toggleJoin();
    else if (a === 'full') toggleFull();
    else if (a === 'help') toggleHelp();
    wake();
  });
  $('join').addEventListener('click', function () { toggleJoin(false); });
  $('help').addEventListener('click', function () { $('help').hidden = true; });

  var idleT;
  document.addEventListener('mousemove', function () {
    document.body.classList.remove('idle'); $('ctrl').classList.add('show');
    clearTimeout(idleT);
    idleT = setTimeout(function () { document.body.classList.add('idle'); $('ctrl').classList.remove('show'); }, 2500);
  });

  var lock = null;
  function wake() {
    if (lock || !navigator.wakeLock) return;
    navigator.wakeLock.request('screen').then(function (l) { lock = l; l.addEventListener('release', function () { lock = null; }); }).catch(function () {});
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { lock = null; wake(); } });

  // refresh the join address every 20 s while in the lobby (Wi-Fi may change)
  setInterval(function () {
    if (S.view && S.view.cur.kind === 'lobby') loadInfo().then(function (changed) { if (changed) { S.key = null; render(S.view); } });
  }, 20000);

  loadInfo().then(poll);
})();
