/* Shared helpers for the big screen and the phones */
(function () {
  var COLORS = ['var(--red)', 'var(--blue)', 'var(--green)', 'var(--yellow)', 'var(--violet)', 'var(--pink)', 'var(--orange)', 'var(--teal)'];
  var OPT_COLORS = ['var(--red)', 'var(--blue)', 'var(--yellow)', 'var(--green)', 'var(--violet)', 'var(--pink)'];
  var LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function hash(s) {
    var h = 0; s = String(s);
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }
  /* "{строил|строила}" -> by gender; unknown -> "строил(а)" */
  function gtext(t, g) {
    return String(t || '').replace(/\{([^{}|]*)\|([^{}|]*)\}/g, function (m, a, b) {
      if (g === 'm') return a;
      if (g === 'f') return b;
      return b.indexOf(a) === 0 ? a + '(' + b.slice(a.length) + ')' : a + '/' + b;
    });
  }
  function media(p) { return p ? '/' + String(p).replace(/^\/+/, '') : ''; }
  function initial(name) { var n = String(name || '?').trim(); return n ? n[0].toUpperCase() : '?'; }

  function Ctx() { this.content = null; this.guests = {}; this.gidx = {}; this.players = {}; this.couples = {}; }
  Ctx.prototype.setContent = function (c) {
    this.content = c; this.guests = {}; this.gidx = {}; this.couples = {};
    var self = this;
    (c.guests || []).forEach(function (g, i) { self.guests[g.id] = g; self.gidx[g.id] = i; });
    (c.extras || []).forEach(function (g, i) { self.guests[g.id] = g; self.gidx[g.id] = (c.guests || []).length + i; });
    (c.couples || []).forEach(function (cp) { self.couples[cp.id] = cp; });
  };
  Ctx.prototype.setPlayers = function (list) {
    var self = this; this.players = {};
    (list || []).forEach(function (p) { self.players[p.key] = p; });
  };
  Ctx.prototype.guestOf = function (key) {
    var p = this.players[key];
    return this.guests[(p && p.guest) || key] || null;
  };
  Ctx.prototype.name = function (key) {
    var p = this.players[key], g = this.guestOf(key);
    return (g && g.name) || (p && p.name) || '?';
  };
  Ctx.prototype.gender = function (key) { var g = this.guestOf(key); return g ? g.g : undefined; };
  Ctx.prototype.color = function (key) {
    var g = this.guestOf(key);
    var i = g ? this.gidx[g.id] : hash(key);
    return COLORS[i % COLORS.length];
  };
  Ctx.prototype.ava = function (key, size, cls, extraStyle) {
    var g = this.guestOf(key), name = this.name(key);
    var photo = g && (g.avatar || g.photo);
    var style = '--s:' + size + ';--c:' + this.color(key) + ';' + (photo ? "background-image:url('" + media(photo) + "');" : '') + (extraStyle || '');
    return '<div class="ava ' + (cls || '') + '" style="' + style + '" title="' + esc(name) + '">' + (photo ? '' : esc(initial(name))) + '</div>';
  };

  window.LIB = { COLORS: COLORS, OPT_COLORS: OPT_COLORS, LETTERS: LETTERS, esc: esc, hash: hash, gtext: gtext, media: media, initial: initial, Ctx: Ctx };
})();
