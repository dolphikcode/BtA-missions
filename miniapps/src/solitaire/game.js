'use strict';

/* Classic Klondike solitaire — tap controls, undo, stats, XP reward on win. */

var SUITS = ['♠', '♥', '♦', '♣'];
var RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

var S = null;            // game state
var sel = null;          // {pile:'waste'|'fnd0..3'|'tab0..6', idx}
var undoStack = [];
var stats = { games: 0, wins: 0, best: 0 };
var drawMode = 1;
var finishing = false;
var metric = null;       // layout metrics

function $(id) { return document.getElementById(id); }
function hasBridge() { return typeof window.miniapp !== 'undefined'; }
function isRed(card) { return card.s === 1 || card.s === 2; }
function pileOf(id) {
  if (id === 'stock') return S.stock;
  if (id === 'waste') return S.waste;
  if (id[0] === 'f') return S.fnd[+id.slice(3)];
  return S.tab[+id.slice(3)];
}
function last(pile) { return pile[pile.length - 1]; }

// ---------- persistence ----------

function saveStats() {
  if (!hasBridge()) return;
  window.miniapp.storage.set('solitaire.stats', JSON.stringify(stats)).catch(function () {});
  window.miniapp.storage.set('solitaire.draw', String(drawMode)).catch(function () {});
}
function saveGame() {
  if (!hasBridge() || !S) return;
  window.miniapp.storage.set('solitaire.game', JSON.stringify(S)).catch(function () {});
}
function restore() {
  if (!hasBridge()) return Promise.resolve(false);
  return Promise.all([
    window.miniapp.storage.get('solitaire.stats').then(function (v) {
      if (v) { try { var s = JSON.parse(v); if (s && typeof s.games === 'number') stats = s; } catch (e) {} }
    }).catch(function () {}),
    window.miniapp.storage.get('solitaire.draw').then(function (v) {
      if (v === '1' || v === '3') drawMode = +v;
    }).catch(function () {}),
    window.miniapp.storage.get('solitaire.game').then(function (v) {
      if (!v) return;
      try {
        var g = JSON.parse(v);
        if (g && g.tab && g.tab.length === 7 && g.fnd && g.fnd.length === 4 && !g.won) {
          S = g;
          S.started = g.moves > 0 ? Date.now() : null;
        }
      } catch (e) {}
    }).catch(function () {}),
  ]).then(function () { return S != null; });
}

// ---------- game rules ----------

function newDeck() {
  var d = [];
  for (var s = 0; s < 4; s++) for (var r = 1; r <= 13; r++) d.push({ r: r, s: s, up: false });
  for (var i = d.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = d[i]; d[i] = d[j]; d[j] = t;
  }
  return d;
}

function deal() {
  var deck = newDeck();
  S = { id: 'g' + Date.now(), stock: [], waste: [], fnd: [[], [], [], []],
        tab: [[], [], [], [], [], [], []], moves: 0, elapsed: 0, started: null, won: false };
  for (var c = 0; c < 7; c++) for (var k = 0; k <= c; k++) S.tab[c].push(deck.pop());
  S.tab.forEach(function (col) { last(col).up = true; });
  S.stock = deck;
  sel = null; undoStack = []; finishing = false;
  stats.games++; saveStats();
  $('win').className = 'hidden';
  render(); saveGame();
}

function snapshot() {
  undoStack.push(JSON.stringify({ id: S.id, stock: S.stock, waste: S.waste, fnd: S.fnd,
    tab: S.tab, moves: S.moves, elapsed: S.elapsed, won: S.won }));
  if (undoStack.length > 150) undoStack.shift();
}
function undo() {
  var raw = undoStack.pop();
  if (!raw) return;
  var prev = JSON.parse(raw);
  S.stock = prev.stock; S.waste = prev.waste; S.fnd = prev.fnd; S.tab = prev.tab;
  S.moves = prev.moves; S.elapsed = prev.elapsed; S.won = prev.won;
  sel = null; finishing = false;
  render(); saveGame();
}

function drawStock() {
  snapshot();
  if (S.stock.length === 0) {
    // recycle waste back to stock (face-down, order preserved for next deal)
    while (S.waste.length) { var c = S.waste.pop(); c.up = false; S.stock.push(c); }
  } else {
    for (var i = 0; i < drawMode && S.stock.length; i++) {
      var c = S.stock.pop(); c.up = true; S.waste.push(c);
    }
  }
  S.moves++;
  sel = null; afterMove();
}

function canFnd(card, f) {
  var p = S.fnd[f];
  if (!p.length) return card.r === 1;
  var t = last(p);
  return t.s === card.s && card.r === t.r + 1;
}
function canTab(card, col) {
  var p = S.tab[col];
  if (!p.length) return card.r === 13;
  var t = last(p);
  return t.up && isRed(t) !== isRed(card) && t.r === card.r + 1;
}

// sel stack = cards from sel.idx to end of its pile
function selCards() { return pileOf(sel.pile).slice(sel.idx); }

function tryMove(dst) {
  var srcPile = pileOf(sel.pile);
  var cards = srcPile.slice(sel.idx);
  var ok = false;
  if (dst[0] === 'f') ok = cards.length === 1 && canFnd(cards[0], +dst.slice(3));
  else if (dst[0] === 't') ok = canTab(cards[0], +dst.slice(3));
  if (!ok) return false;

  snapshot();
  srcPile.splice(sel.idx, cards.length);
  pileOf(dst).push.apply(pileOf(dst), cards);
  // reveal newly exposed tableau card
  if (sel.pile[0] === 't' && srcPile.length && !last(srcPile).up) last(srcPile).up = true;
  S.moves++;
  sel = null;
  afterMove();
  return true;
}

function autoFoundation() {
  // only a stack of exactly one card can go to a foundation
  var p = pileOf(sel.pile);
  if (sel.idx !== p.length - 1) return false;
  var c = last(p);
  for (var f = 0; f < 4; f++) if (canFnd(c, f)) return tryMove('fnd' + f);
  return false;
}

function afterMove() {
  if (!S.started) S.started = Date.now(); // timer starts on the first move
  if (S.fnd.reduce(function (n, p) { return n + p.length; }, 0) === 52) win();
  render(); saveGame();
}

function win() {
  S.won = true; S.started = null;
  stats.wins++;
  if (!stats.best || S.elapsed < stats.best) stats.best = S.elapsed;
  saveStats(); saveGame();
  if (hasBridge() && window.miniapp.game) {
    window.miniapp.game.grantReward({ resource: 'xp', amount: 25, key: 'win-' + S.id }).catch(function () {});
  }
  $('win-stats').textContent = S.elapsedText || fmtTime(S.elapsed) + ' · ' + S.moves + ' moves';
  $('win').className = '';
}

function allRevealed() {
  return S.stock.length === 0 && S.tab.every(function (c) { return c.every(function (k) { return k.up; }); });
}
function maybeAutoFinish() {
  if (!finishing && !S.won && allRevealed()) startFinish();
}
function startFinish() {
  if (finishing) return;
  finishing = true;
  var iv = setInterval(function () {
    finishStep();
    if (!finishing) clearInterval(iv);
  }, 120);
}

function finishStep() {
  var moved = false;
  var w = last(S.waste);
  if (w) for (var f = 0; f < 4 && !moved; f++) if (canFnd(w, f)) { sel = { pile: 'waste', idx: S.waste.length - 1 }; moved = tryMove('fnd' + f); }
  if (!moved) for (var t = 0; t < 7 && !moved; t++) {
    var p = S.tab[t]; var c = last(p);
    if (c && c.up) for (var f2 = 0; f2 < 4 && !moved; f2++) if (canFnd(c, f2)) { sel = { pile: 'tab' + t, idx: p.length - 1 }; moved = tryMove('fnd' + f2); }
  }
  if (!moved || S.won) finishing = false;
}

// ---------- input ----------

var drag = null;      // pointer-drag state
var hoverEl = null;   // highlighted drop target
var lastDragEnd = 0;  // suppress the click event that follows a real drag

function stackLen() { return pileOf(sel.pile).length - sel.idx; }

function dropTarget(x, y) {
  var single = stackLen() === 1;
  for (var f = 0; f < 4; f++) {
    var r = $('fnd' + f).getBoundingClientRect();
    if (single && x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) return 'fnd' + f;
  }
  var pad = metric.gap / 2;
  var bottom = $('board').getBoundingClientRect().bottom;
  for (var t = 0; t < 7; t++) {
    var r2 = $('tab' + t).getBoundingClientRect();
    if ('tab' + t === sel.pile) continue;
    if (x >= r2.left - pad && x <= r2.right + pad && y >= r2.top - 6 && y <= bottom) return 'tab' + t;
  }
  return null;
}
function dropAllowed(dst) {
  var cards = selCards();
  if (dst[0] === 'f') return cards.length === 1 && canFnd(cards[0], +dst.slice(3));
  if (dst[0] === 't') return canTab(cards[0], +dst.slice(3));
  return false;
}
function highlightDrop(x, y) {
  var dst = dropTarget(x, y);
  var el = dst && dropAllowed(dst) ? $(dst) : null;
  if (el === hoverEl) return;
  if (hoverEl) hoverEl.classList.remove('drop-ok');
  hoverEl = el;
  if (el) el.classList.add('drop-ok');
}
function clearDrop() {
  if (hoverEl) { hoverEl.classList.remove('drop-ok'); hoverEl = null; }
}

function cardAt(pileId, idx) {
  var p = pileOf(pileId);
  return idx >= 0 && idx < p.length ? p[idx] : null;
}
function selectable(pileId, idx) {
  var p = pileOf(pileId); var c = cardAt(pileId, idx);
  if (!c || !c.up) return false;
  if (pileId === 'waste' || pileId[0] === 'f') return idx === p.length - 1;
  return true; // tableau: any face-up card starts a movable stack
}

function tap(pileId, idx) {
  if (S.won || finishing) return;
  if (pileId === 'stock') { drawStock(); return; }
  if (sel) {
    if (sel.pile === pileId && sel.idx === idx) { autoFoundation(); return; }
    if (tryMove(pileId)) return;
    // move rejected — reselect tapped card if it is selectable
    sel = null;
    if (idx >= 0 && selectable(pileId, idx)) sel = { pile: pileId, idx: idx };
    render();
    return;
  }
  if (idx >= 0 && selectable(pileId, idx)) { sel = { pile: pileId, idx: idx }; render(); }
  else if (idx < 0 && pileId[0] === 'f') render(); // empty foundation tap: nothing
  else render();
}

// ---------- render ----------

function layout() {
  var board = $('board');
  var boardW = Math.min(board.parentElement.clientWidth, 600);
  var gap = Math.max(3, boardW * 0.014);
  var cardW = Math.floor((boardW - 6 * gap) / 7);
  var cardH = Math.round(cardW * 1.42);
  var topH = cardH;
  var tabY = topH + Math.round(cardH * 0.25);
  var avail = window.innerHeight - board.offsetTop - tabY - 60;
  metric = { w: cardW, h: cardH, gap: gap, tabY: tabY, boardW: boardW, avail: Math.max(avail, cardH) };
  board.style.width = boardW + 'px';
  board.style.height = (tabY + metric.avail + 20) + 'px';
}

function pos(slotEl, x, y) {
  slotEl.style.left = x + 'px'; slotEl.style.top = y + 'px';
  slotEl.style.width = metric.w + 'px'; slotEl.style.height = metric.h + 'px';
}

function makeCard(c, x, y, z, pileId, idx, selected) {
  var el = document.createElement('div');
  el.className = 'card' + (c.up ? '' : ' back') + (c.up && isRed(c) ? ' red' : '') + (selected ? ' sel' : '');
  el.style.left = x + 'px'; el.style.top = y + 'px';
  el.style.width = metric.w + 'px'; el.style.height = metric.h + 'px';
  el.style.zIndex = z;
  el.style.fontSize = Math.round(metric.w * 0.32) + 'px';
  if (c.up) {
    el.innerHTML = '<span class="idx"><span class="r">' + RANKS[c.r - 1] + '</span><span class="s">' + SUITS[c.s] + '</span></span>' +
      '<span class="pip">' + SUITS[c.s] + '</span>';
  }
  el.dataset.pile = pileId; el.dataset.idx = idx;
  return el;
}

function render() {
  layout();
  var board = $('board');
  var w = metric.w, g = metric.gap, h = metric.h;
  board.querySelectorAll('.card').forEach(function (n) { n.remove(); });

  // top row: foundations cols 0..3, waste col5 (fans left into col4), stock col6
  for (var f = 0; f < 4; f++) pos($('fnd' + f), f * (w + g), 0);
  pos($('waste'), 5 * (w + g), 0);
  pos($('stock'), 6 * (w + g), 0);
  for (var t = 0; t < 7; t++) pos($('tab' + t), t * (w + g), metric.tabY);

  $('stock').innerHTML = '';
  $('waste').innerHTML = '';
  for (var i = 0; i < 4; i++) $('fnd' + i).innerHTML = '<div class="hint">' + SUITS[i] + '</div>';

  // stock — show back or recycle hint
  if (S.stock.length) {
    $('stock').appendChild(makeCard({ r: 0, s: 0, up: false }, 0, 0, 1, 'stock', -1));
  } else {
    $('stock').innerHTML = S.waste.length ? '<div class="hint">↺</div>' : '';
  }

  // waste — fan up to 3 cards leftwards (top card sits on the slot)
  var wv = S.waste.slice(-3);
  wv.forEach(function (c, i) {
    var realIdx = S.waste.length - wv.length + i;
    var selc = sel && sel.pile === 'waste' && sel.idx === realIdx;
    var el = makeCard(c, -(wv.length - 1 - i) * w * 0.28, 0, i + 1, 'waste', realIdx, selc);
    el.style.width = w + 'px';
    $('waste').appendChild(el);
  });

  // foundations
  for (var f2 = 0; f2 < 4; f2++) {
    var fp = S.fnd[f2];
    if (fp.length) {
      var top = last(fp);
      var selc2 = sel && sel.pile === 'fnd' + f2 && sel.idx === fp.length - 1;
      var fel = makeCard(top, 0, 0, 1, 'fnd' + f2, fp.length - 1, selc2);
      $('fnd' + f2).appendChild(fel);
    }
  }

  // tableau columns
  var dnOv = h * 0.14, upOv = h * 0.30, minOv = h * 0.10;
  for (var col = 0; col < 7; col++) {
    var p = S.tab[col];
    var dn = 0, up = 0;
    p.forEach(function (c) { if (c.up) up++; else dn++; });
    var ov = upOv;
    var need = dn * dnOv + Math.max(0, up - 1) * ov + h;
    if (need > metric.avail) ov = Math.max(minOv, (metric.avail - dn * dnOv - h) / Math.max(1, up - 1));
    var y = 0;
    for (var j = 0; j < p.length; j++) {
      var c2 = p[j];
      if (j > 0) y += p[j - 1].up ? ov : dnOv;
      var selc3 = sel && sel.pile === 'tab' + col && j >= sel.idx;
      $('tab' + col).appendChild(makeCard(c2, 0, Math.round(y), j + 1, 'tab' + col, j, selc3));
    }
    $('tab' + col).style.height = Math.max(h, y + h) + 'px';
  }

  $('moves').textContent = S.moves + ' moves';
  $('time').textContent = fmtTime(S.elapsed);
  $('score').textContent = stats.wins + ' wins' + (stats.best ? ' · best ' + fmtTime(stats.best) : '');
  $('btn-draw').textContent = 'Draw ' + drawMode;
  maybeAutoFinish();
}

function fmtTime(sec) {
  var m = Math.floor(sec / 60), s = sec % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

// ---------- wiring ----------

$('board').addEventListener('click', function (e) {
  if (Date.now() - lastDragEnd < 300) return;
  var card = e.target.closest('.card');
  if (card) { tap(card.dataset.pile, +card.dataset.idx); return; }
  var pile = e.target.closest('.slot, .col');
  if (pile) tap(pile.id, -1);
});

// drag & drop — pointer down on a card picks it (and its stack) up
$('board').addEventListener('pointerdown', function (e) {
  if (!S || S.won || finishing) return;
  var card = e.target.closest('.card');
  if (!card) return;
  var pile = card.dataset.pile, idx = +card.dataset.idx;
  if (pile === 'stock' || !selectable(pile, idx)) return;
  drag = { pile: pile, idx: idx, x0: e.clientX, y0: e.clientY, active: false, els: null };
});

document.addEventListener('pointermove', function (e) {
  if (!drag) return;
  var dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
  if (!drag.active && Math.abs(dx) + Math.abs(dy) < 10) return;
  if (!drag.active) {
    drag.active = true;
    sel = { pile: drag.pile, idx: drag.idx };
    var els = [];
    document.querySelectorAll('#board .card').forEach(function (n) {
      if (n.dataset.pile !== drag.pile) return;
      var i = +n.dataset.idx;
      if (drag.pile[0] === 't' ? i >= drag.idx : i === drag.idx) els.push(n);
    });
    drag.els = els;
    els.forEach(function (n) { n.style.zIndex = 1000; n.classList.add('sel'); });
  }
  drag.els.forEach(function (n) { n.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; });
  highlightDrop(e.clientX, e.clientY);
});

function endDrag(e) {
  if (!drag) return;
  var d = drag; drag = null;
  clearDrop();
  if (!d.active) { drag = null; return; }
  lastDragEnd = Date.now();
  sel = { pile: d.pile, idx: d.idx };
  var dst = e.clientX == null ? null : dropTarget(e.clientX, e.clientY);
  if (dst && tryMove(dst)) return; // tryMove re-renders
  sel = null;
  render(); // snap back
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', function () { endDrag({}); });
$('btn-new').onclick = function () {
  if (S && !S.won && S.moves > 0) $('confirm-new').className = '';
  else deal();
};
$('btn-again').onclick = deal;
$('btn-new-yes').onclick = function () { $('confirm-new').className = 'hidden'; deal(); };
$('btn-new-no').onclick = function () { $('confirm-new').className = 'hidden'; };
$('btn-undo').onclick = undo;
$('btn-draw').onclick = function () { drawMode = drawMode === 1 ? 3 : 1; saveStats(); render(); };

window.addEventListener('resize', render);

setInterval(function () {
  if (S && !S.won && S.started) { S.elapsed++; $('time').textContent = fmtTime(S.elapsed); if (S.elapsed % 15 === 0) saveGame(); }
}, 1000);

if (hasBridge() && window.miniapp.ui && window.miniapp.ui.setTitle) {
  window.miniapp.ui.setTitle('Solitaire');
}

restore().then(function (restored) {
  if (!restored) deal();
  else { sel = null; render(); }
});
