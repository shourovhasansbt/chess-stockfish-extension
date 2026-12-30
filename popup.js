'use strict';
const $ = id => document.getElementById(id);
const C = window.ChessLogic;
const GLYPH = { K: '\u265A', Q: '\u265B', R: '\u265C', B: '\u265D', N: '\u265E', P: '\u265F' };

let flipped = false;
let view = { fen: C.START_FEN, bestmove: null, lastFrom: null, lastTo: null, label: 'Start position' };
let game = null;        // parsed PGN
let analyses = [];      // per position index 0..moves.length : engine result or null
let ply = 0;            // current position index in game
let cancelFlag = false;
let busy = false;

// ---------- eval helpers ----------
function evalCpOf(r) {
  if (!r) return null;
  if (r.mate !== null && r.mate !== undefined) return r.mate > 0 ? 1500 : -1500;
  return r.evalCp;
}
function fmtEval(r) {
  if (!r) return '—';
  if (r.mate !== null && r.mate !== undefined) {
    if (r.mate === 0) return 'Checkmate';
    return (r.mate > 0 ? 'M' : '-M') + Math.abs(r.mate);
  }
  if (r.evalCp === null || r.evalCp === undefined) return '—';
  return (r.evalCp >= 0 ? '+' : '') + (r.evalCp / 100).toFixed(2);
}
function fmtEvalLong(r) {
  if (r && r.mate !== null && r.mate !== undefined && r.mate !== 0)
    return 'Mate in ' + Math.abs(r.mate) + (r.mate > 0 ? ' for White' : ' for Black');
  return fmtEval(r) + ' (White perspective)';
}

// ---------- board rendering ----------
function renderBoard() {
  const board = $('board');
  board.querySelectorAll('.sq').forEach(el => el.remove());
  let pos;
  try { pos = C.parseFen(view.fen); } catch (e) { pos = C.parseFen(C.START_FEN); }
  for (let ri = 0; ri < 8; ri++) {
    for (let f = 0; f < 8; f++) {
      const file = flipped ? 7 - f : f;
      const rank = flipped ? ri : 7 - ri; // rank 0 = rank 1
      const sq = 'abcdefgh'[file] + (rank + 1);
      const div = document.createElement('div');
      div.className = 'sq ' + ((file + rank) % 2 === 1 ? 'light' : 'dark');
      if (sq === view.lastFrom || sq === view.lastTo) div.classList.add('hl');
      div.style.left = (f * 40) + 'px';
      div.style.top = (ri * 40) + 'px';
      const piece = pos.board[(7 - rank) * 8 + file];
      if (piece) {
        const span = document.createElement('span');
        span.textContent = GLYPH[piece.toUpperCase()];
        span.className = piece === piece.toUpperCase() ? 'piece-w' : 'piece-b';
        div.appendChild(span);
      }
      if (f === 0) {
        const c = document.createElement('span');
        c.className = 'coord'; c.textContent = rank + 1;
        c.style.left = '2px'; c.style.top = '1px';
        c.style.color = (file + rank) % 2 === 1 ? '#b58863' : '#f0d9b5';
        div.appendChild(c);
      }
      if (ri === 7) {
        const c = document.createElement('span');
        c.className = 'coord'; c.textContent = 'abcdefgh'[file];
        c.style.right = '2px'; c.style.bottom = '1px';
        c.style.color = (file + rank) % 2 === 1 ? '#b58863' : '#f0d9b5';
        div.appendChild(c);
      }
      board.appendChild(div);
    }
  }
  drawArrow(view.bestmove);
  $('posLabel').textContent = view.label;
}

function squareXY(sq) {
  let file = sq.charCodeAt(0) - 97, rank = +sq[1] - 1;
  if (flipped) { file = 7 - file; rank = 7 - rank; }
  return [file * 100 + 50, (7 - rank) * 100 + 50];
}
function drawArrow(uci) {
  const svg = $('arrow');
  if (!uci || uci.length < 4 || uci === '(none)') { svg.innerHTML = ''; return; }
  const [x1, y1] = squareXY(uci.slice(0, 2));
  const [x2, y2] = squareXY(uci.slice(2, 4));
  const hl = (x, y) => `<rect x="${x - 50}" y="${y - 50}" width="100" height="100" fill="rgba(21,128,61,.35)"/>`;
  svg.innerHTML = hl(x1, y1) + hl(x2, y2) +
    `<defs><marker id="ah" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto">
       <path d="M0,0 L4,2 L0,4 z" fill="rgba(21,128,61,.92)"/></marker></defs>
     <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(21,128,61,.92)"
           stroke-width="16" stroke-linecap="round" marker-end="url(#ah)"/>`;
}

function setEvalBar(r) {
  const cp = evalCpOf(r);
  if (cp === null) { $('evalFill').style.height = '50%'; $('evalText').textContent = '—'; return; }
  const pct = 50 + 50 * (2 / (1 + Math.exp(-cp / 350)) - 1);
  $('evalFill').style.height = pct.toFixed(1) + '%';
  $('evalText').textContent = fmtEval(r);
}

function showResult(r, fen) {
  if (!r) return;
  const san = r.bestmove ? C.uciToSan(fen, r.bestmove) : null;
  $('result').innerHTML =
    (san ? 'Best move: <b>' + san + '</b> <span class="small">(' + r.bestmove + ')</span>' : 'No legal move (game over)') +
    '<br>Eval: <b>' + fmtEvalLong(r) + '</b> · depth ' + r.depth +
    (r.pv && r.pv.length > 1 ? '<br><span class="small">Line: ' + pvToSan(fen, r.pv.slice(0, 8)) + '</span>' : '');
  setEvalBar(r);
}
function pvToSan(fen, pv) {
  try {
    let pos = C.parseFen(fen);
    const out = [];
    for (const uci of pv) {
      const m = C.legalMoves(pos).find(x => C.moveUci(x) === uci);
      if (!m) break;
      out.push(C.moveToSan(pos, m));
      pos = C.applyMove(pos, m);
    }
    return out.join(' ') || pv.join(' ');
  } catch (e) { return pv.join(' '); }
}

// ---------- engine ----------
async function analyze(fen, depth) {
  const res = await chrome.runtime.sendMessage({ type: 'analyze', fen, depth });
  if (!res || !res.ok) throw new Error((res && res.error) || 'No engine response');
  return res.result;
}

// ---------- FEN ----------
async function analyzeFen(fen) {
  let pos;
  try { pos = C.parseFen(fen); } catch (e) { $('result').textContent = 'Error: ' + e.message; return; }
  fen = C.toFen(pos);
  game = null; analyses = []; ply = 0;
  $('moveList').style.display = 'none'; $('legend').style.display = 'none'; $('summary').textContent = '';
  view = { fen, bestmove: null, lastFrom: null, lastTo: null, label: (pos.turn === 'w' ? 'White' : 'Black') + ' to move' };
  renderBoard();
  $('result').textContent = 'Calculating…';
  try {
    const r = await analyze(fen, +$('depth').value);
    view.bestmove = r.bestmove;
    renderBoard();
    showResult(r, fen);
  } catch (e) { $('result').textContent = 'Error: ' + e.message; }
}

// ---------- PGN ----------
function classify(move, before, after) {
  if (!before || !after) return null;
  if (before.bestmove && before.bestmove === move.uci) return { mark: '✓', cls: 'best', label: 'best' };
  const b = evalCpOf(before), a = evalCpOf(after);
  if (b === null || a === null) return null;
  const loss = move.color === 'w' ? b - a : a - b;
  if (loss >= 300) return { mark: '??', cls: 'blunder', label: 'blunder', loss };
  if (loss >= 150) return { mark: '?', cls: 'mistake', label: 'mistake', loss };
  if (loss >= 80) return { mark: '?!', cls: 'inacc', label: 'inaccuracy', loss };
  return null;
}

function renderMoveList() {
  if (!game) return;
  const el = $('moveList');
  el.style.display = 'block';
  $('legend').style.display = 'block';
  let html = '<table>';
  for (let i = 0; i < game.moves.length; i += 2) {
    html += '<tr><td class="num">' + game.moves[i].moveNumber + '.</td>';
    for (let j = i; j < Math.min(i + 2, game.moves.length); j++) {
      const mv = game.moves[j];
      const after = analyses[j + 1];
      const tag = classify(mv, analyses[j], analyses[j + 1]);
      html += '<td class="mv' + (ply === j + 1 ? ' active' : '') + '" data-ply="' + (j + 1) + '">' +
        mv.san +
        (tag ? ' <span class="' + tag.cls + '">' + tag.mark + '</span>' : '') +
        (after ? ' <span class="ev">' + fmtEval(after) + '</span>' : '') +
        '</td>';
    }
    if (i + 1 >= game.moves.length) html += '<td></td>';
    html += '</tr>';
  }
  el.innerHTML = html + '</table>';
  el.querySelectorAll('td.mv').forEach(td => td.onclick = () => goToPly(+td.dataset.ply));
  const active = el.querySelector('td.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function renderSummary() {
  if (!game) { $('summary').textContent = ''; return; }
  const counts = { w: { blunder: 0, mistake: 0, inaccuracy: 0 }, b: { blunder: 0, mistake: 0, inaccuracy: 0 } };
  let done = 0;
  game.moves.forEach((mv, i) => {
    const tag = classify(mv, analyses[i], analyses[i + 1]);
    if (analyses[i] && analyses[i + 1]) done++;
    if (tag && counts[mv.color][tag.label] !== undefined) counts[mv.color][tag.label]++;
  });
  const names = (game.headers.White || 'White') + ' vs ' + (game.headers.Black || 'Black');
  $('summary').textContent = names + ' — analyzed ' + done + '/' + game.moves.length + ' moves. ' +
    'White: ' + counts.w.blunder + ' blunders, ' + counts.w.mistake + ' mistakes, ' + counts.w.inaccuracy + ' inaccuracies. ' +
    'Black: ' + counts.b.blunder + ' blunders, ' + counts.b.mistake + ' mistakes, ' + counts.b.inaccuracy + ' inaccuracies.';
}

function goToPly(n) {
  if (!game) return;
  ply = Math.max(0, Math.min(game.moves.length, n));
  const fen = ply === 0 ? game.startFen : game.moves[ply - 1].fenAfter;
  const mv = ply > 0 ? game.moves[ply - 1] : null;
  const r = analyses[ply];
  view = {
    fen,
    bestmove: r ? r.bestmove : null,
    lastFrom: mv ? mv.from : null,
    lastTo: mv ? mv.to : null,
    label: ply === 0 ? 'Start position'
      : mv.moveNumber + (mv.color === 'w' ? '. ' : '... ') + mv.san + ' (' + ply + '/' + game.moves.length + ')',
  };
  renderBoard();
  if (r) {
    showResult(r, fen);
    if (mv) {
      const tag = classify(mv, analyses[ply - 1], analyses[ply]);
      if (tag && tag.label !== 'best') {
        const bestSan = analyses[ply - 1] && analyses[ply - 1].bestmove
          ? C.uciToSan(mv.fenBefore, analyses[ply - 1].bestmove) : null;
        $('result').innerHTML += '<br><span class="' + tag.cls + '">' + mv.san + ' ' + tag.mark + ' ' + tag.label +
          '</span>' + (bestSan ? ' — best was <b>' + bestSan + '</b>' : '');
      } else if (tag) {
        $('result').innerHTML += '<br><span class="best">' + mv.san + ' ✓ best move</span>';
      }
    }
  } else {
    $('result').textContent = 'Not analyzed yet.';
    setEvalBar(null);
  }
  renderMoveList();
}

async function analyzePgn() {
  if (busy) return;
  const text = $('pgn').value.trim();
  if (!text) { $('result').textContent = 'Paste a PGN first.'; return; }
  try { game = C.parsePgn(text); }
  catch (e) { $('result').textContent = 'PGN error: ' + e.message; return; }
  analyses = new Array(game.moves.length + 1).fill(null);
  busy = true; cancelFlag = false;
  $('analyzePgn').disabled = true;
  $('cancelPgn').style.display = '';
  $('progress').style.display = 'block';
  const depth = Math.min(+$('depth').value, 16);
  goToPly(0);
  try {
    for (let i = 0; i <= game.moves.length; i++) {
      if (cancelFlag) break;
      const fen = i === 0 ? game.startFen : game.moves[i - 1].fenAfter;
      $('progressFill').style.width = Math.round(i / (game.moves.length + 1) * 100) + '%';
      $('result').textContent = 'Analyzing position ' + (i + 1) + ' of ' + (game.moves.length + 1) + ' (depth ' + depth + ')…';
      analyses[i] = await analyze(fen, depth);
      renderMoveList(); renderSummary();
      if (ply === i) goToPly(i);
    }
    $('progressFill').style.width = '100%';
    if (cancelFlag) $('result').textContent = 'Analysis cancelled.';
    else goToPly(game.moves.length);
  } catch (e) {
    $('result').textContent = 'Error: ' + e.message;
  } finally {
    busy = false;
    $('analyzePgn').disabled = false;
    $('cancelPgn').style.display = 'none';
    setTimeout(() => { $('progress').style.display = 'none'; }, 600);
    renderMoveList(); renderSummary();
  }
}

// ---------- wiring ----------
chrome.storage.local.get(['enabled', 'depth', 'lastResult'], (s) => {
  $('enabled').checked = s.enabled !== false;
  $('depth').value = s.depth || 18;
  $('depthVal').textContent = s.depth || 18;
  if (s.lastResult && s.lastResult.fen) {
    view = { fen: s.lastResult.fen, bestmove: s.lastResult.bestmove, lastFrom: null, lastTo: null, label: 'Current Chess.com position' };
    $('fen').value = s.lastResult.fen;
    renderBoard();
    showResult(s.lastResult, s.lastResult.fen);
  } else {
    renderBoard();
  }
});
$('enabled').onchange = e => chrome.storage.local.set({ enabled: e.target.checked });
$('depth').oninput = e => { $('depthVal').textContent = e.target.value; chrome.storage.local.set({ depth: +e.target.value }); };
$('analyzeFen').onclick = () => { const f = $('fen').value.trim(); if (f) analyzeFen(f); };
$('startPos').onclick = () => { $('fen').value = C.START_FEN; analyzeFen(C.START_FEN); };
$('analyzePgn').onclick = analyzePgn;
$('cancelPgn').onclick = () => { cancelFlag = true; };
$('flip').onclick = () => { flipped = !flipped; renderBoard(); };
$('first').onclick = () => goToPly(0);
$('prev').onclick = () => goToPly(ply - 1);
$('next').onclick = () => goToPly(ply + 1);
$('last').onclick = () => { if (game) goToPly(game.moves.length); };
document.addEventListener('keydown', e => {
  if (/TEXTAREA|INPUT/.test(document.activeElement.tagName)) return;
  if (e.key === 'ArrowLeft') goToPly(ply - 1);
  if (e.key === 'ArrowRight') goToPly(ply + 1);
});
renderBoard();
