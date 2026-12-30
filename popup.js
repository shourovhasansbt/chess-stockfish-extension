'use strict';
const $ = id => document.getElementById(id);
const C = window.ChessLogic;
const GLYPH = { K: '\u265A', Q: '\u265B', R: '\u265C', B: '\u265D', N: '\u265E', P: '\u265F' };
const PIECE_NAME = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' };

let flipped = false;
let view = { fen: C.START_FEN, bestmove: null, lastFrom: null, lastTo: null, label: 'Start position' };
let game = null;        // parsed PGN
let analyses = [];      // per position index 0..moves.length : engine result or null
let ply = 0;            // current position index in game
let cancelFlag = false;
let busy = false;
let pieceSel = null;    // {fen, square, piece, turn, moves:[{uci,san,to}], rows:null|[], selected, depth}
let pieceToken = 0;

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
  const selActive = pieceSel && pieceSel.fen === view.fen;
  const targetSquares = selActive ? new Set(pieceSel.moves.map(m => m.to)) : new Set();
  for (let ri = 0; ri < 8; ri++) {
    for (let f = 0; f < 8; f++) {
      const file = flipped ? 7 - f : f;
      const rank = flipped ? ri : 7 - ri; // rank 0 = rank 1
      const sq = 'abcdefgh'[file] + (rank + 1);
      const div = document.createElement('div');
      div.className = 'sq ' + ((file + rank) % 2 === 1 ? 'light' : 'dark');
      if (sq === view.lastFrom || sq === view.lastTo) div.classList.add('hl');
      if (selActive && sq === pieceSel.square) div.classList.add('sel');
      div.dataset.square = sq;
      div.title = sq;
      div.style.left = (f * 40) + 'px';
      div.style.top = (ri * 40) + 'px';
      const piece = pos.board[(7 - rank) * 8 + file];
      if (piece && (piece === piece.toUpperCase()) === (pos.turn === 'w')) div.classList.add('clickable');
      div.onclick = () => onSquareClick(sq);
      if (targetSquares.has(sq)) {
        const dot = document.createElement('span');
        dot.className = 'dot';
        div.appendChild(dot);
      }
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
  if (selActive && pieceSel.rows && pieceSel.rows.length) {
    // faint arrows for every move of the piece, green for its best, orange for the selected row
    const arrows = [...pieceSel.rows].reverse().map((r, i) => ({
      uci: r.uci,
      color: r.uci === pieceSel.selected ? 'rgba(249,115,22,.95)'
        : i === pieceSel.rows.length - 1 ? 'rgba(21,128,61,.95)' : 'rgba(56,189,248,.45)',
      width: r.uci === pieceSel.selected || i === pieceSel.rows.length - 1 ? 17 : 9,
    }));
    drawArrows(arrows);
  } else if (selActive) {
    drawArrows(pieceSel.moves.map(m => ({ uci: m.uci, color: 'rgba(56,189,248,.5)', width: 9 })));
  } else {
    drawArrow(view.bestmove);
  }
  $('posLabel').textContent = view.label;
}

function squareXY(sq) {
  let file = sq.charCodeAt(0) - 97, rank = +sq[1] - 1;
  if (flipped) { file = 7 - file; rank = 7 - rank; }
  return [file * 100 + 50, (7 - rank) * 100 + 50];
}
function drawArrows(arrows) {
  const svg = $('arrow');
  const list = (arrows || []).filter(a => a.uci && a.uci.length >= 4 && a.uci !== '(none)');
  if (!list.length) { svg.innerHTML = ''; return; }
  let defs = '', body = '';
  list.forEach((a, i) => {
    const [x1, y1] = squareXY(a.uci.slice(0, 2));
    const [x2, y2] = squareXY(a.uci.slice(2, 4));
    defs += `<marker id="ah${i}" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto">
       <path d="M0,0 L4,2 L0,4 z" fill="${a.color}"/></marker>`;
    body += `<rect x="${x1 - 50}" y="${y1 - 50}" width="100" height="100" fill="rgba(21,128,61,.22)"/>
     <rect x="${x2 - 50}" y="${y2 - 50}" width="100" height="100" fill="rgba(21,128,61,.22)"/>
     <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${a.color}"
           stroke-width="${a.width || 16}" stroke-linecap="round" marker-end="url(#ah${i})"/>`;
  });
  svg.innerHTML = '<defs>' + defs + '</defs>' + body;
}
function drawArrow(uci) {
  drawArrows(uci ? [{ uci, color: 'rgba(21,128,61,.92)', width: 16 }] : []);
}

function setEvalBar(r) {
  const cp = evalCpOf(r);
  if (cp === null) {
    $('evalFill').style.width = '50%';
    $('evalScore').textContent = '—';
    $('evalAdv').textContent = 'Evaluation';
    return;
  }
  const pct = 50 + 50 * (2 / (1 + Math.exp(-cp / 350)) - 1);
  $('evalFill').style.width = pct.toFixed(1) + '%';
  $('evalScore').textContent = fmtEval(r);
  $('evalAdv').textContent = cp > 25 ? 'White is better' : cp < -25 ? 'Black is better' : 'Equal';
}

function showResult(r, fen) {
  if (!r) return;
  const san = r.bestmove ? C.uciToSan(fen, r.bestmove) : null;
  const turn = (fen || '').split(' ')[1] === 'b' ? 'Black' : 'White';
  $('result').innerHTML =
    (san ? turn + ' to move — Best move: <b>' + san + '</b> <span class="small">(' + r.bestmove + ')</span>' : 'No legal move (game over)') +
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
async function analyze(fen, depth, maxTimeMs) {
  // The Chess.com content script shares this engine; if its newer search
  // supersedes ours, retry instead of showing a stale/empty result.
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await chrome.runtime.sendMessage(
      { type: 'analyze', fen, depth, maxTimeMs: maxTimeMs || 0 });
    if (!res || !res.ok) throw new Error((res && res.error) || 'No engine response');
    if (!res.result.superseded) return res.result;
  }
  throw new Error('Engine busy, please try again');
}


// ---------- piece-wise analysis ----------
function clearPieceSelection(rerender) {
  pieceSel = null;
  pieceToken++;
  $('piecePanel').style.display = 'none';
  $('piecePanel').innerHTML = '';
  if (rerender !== false) renderBoard();
}

function pieceTitle() {
  return (pieceSel.turn === 'w' ? 'White ' : 'Black ') +
    PIECE_NAME[pieceSel.piece.toUpperCase()] + ' on ' + pieceSel.square;
}

function renderPiecePanel(message) {
  const el = $('piecePanel');
  if (!pieceSel && !message) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  if (message) {
    el.innerHTML = '<div class="head"><span>Piece analysis</span>' +
      '<button class="close" id="pieceClose">×</button></div><div>' + message + '</div>';
  } else if (!pieceSel.rows) {
    el.innerHTML = '<div class="head"><span>' + pieceTitle() + '</span>' +
      '<button class="close" id="pieceClose">×</button></div>' +
      '<div>Analyzing ' + pieceSel.moves.length + ' legal move' +
      (pieceSel.moves.length === 1 ? '' : 's') + ' at depth ' + pieceSel.depth + '…</div>';
  } else {
    const bestCp = evalCpOf(pieceSel.rows[0]);
    let html = '<div class="head"><span>' + pieceTitle() + ' — ' +
      pieceSel.rows.length + ' legal move' + (pieceSel.rows.length === 1 ? '' : 's') + '</span>' +
      '<button class="close" id="pieceClose">×</button></div>' +
      '<table><tr><th>Move</th><th>Eval</th><th>Loss vs best</th><th></th></tr>';
    pieceSel.rows.forEach((r, i) => {
      const cp = evalCpOf(r);
      let loss = '—';
      if (cp !== null && bestCp !== null) {
        const lost = pieceSel.turn === 'w' ? bestCp - cp : cp - bestCp;
        loss = i === 0 ? '0.00' : (lost / 100).toFixed(2);
      }
      html += '<tr class="mv' + (i === 0 ? ' bestRow' : '') +
        (r.uci === pieceSel.selected ? ' selected' : '') + '" data-uci="' + r.uci + '">' +
        '<td><b>' + r.san + '</b></td><td>' + fmtEval(r) + '</td><td>' + loss + '</td>' +
        '<td>' + (i === 0 ? '<span class="badge">Best</span>' : '') + '</td></tr>';
    });
    html += '</table><div class="small">Depth ' + pieceSel.depth +
      ' · eval from White perspective · click a move to see its arrow</div>';
    el.innerHTML = html;
    el.querySelectorAll('tr.mv').forEach(tr => tr.onclick = () => {
      pieceSel.selected = tr.dataset.uci;
      const row = pieceSel.rows.find(r => r.uci === tr.dataset.uci);
      renderBoard();
      renderPiecePanel();
      if (row) setEvalBar(row);
    });
  }
  const close = $('pieceClose');
  if (close) close.onclick = () => clearPieceSelection();
}

function pieceDepth(moveCount) {
  // Many legal moves (e.g. a queen) at high depth would take too long with MultiPV
  const cap = moveCount <= 6 ? 15 : moveCount <= 12 ? 13 : moveCount <= 20 ? 12 : 11;
  return Math.min(+$('depth').value, cap);
}

async function onSquareClick(sq) {
  if (busy) { renderPiecePanel('Wait for the PGN analysis to finish first.'); return; }
  let pos;
  try { pos = C.parseFen(view.fen); } catch (e) { return; }
  const piece = pos.board[C.sqIndex(sq)];
  if (pieceSel && pieceSel.square === sq && pieceSel.fen === view.fen) {
    clearPieceSelection();
    return;
  }
  if (!piece || (piece === piece.toUpperCase()) !== (pos.turn === 'w')) {
    clearPieceSelection(false);
    renderBoard();
    renderPiecePanel('It is ' + (pos.turn === 'w' ? 'White' : 'Black') +
      ' to move — click a ' + (pos.turn === 'w' ? 'White' : 'Black') +
      ' piece to analyze all its legal moves.');
    return;
  }
  const moves = C.legalMoves(pos)
    .filter(m => C.sqName(m.from) === sq)
    .map(m => ({ uci: C.moveUci(m), san: C.moveToSan(pos, m), to: C.sqName(m.to) }));
  pieceSel = {
    fen: view.fen, square: sq, piece, turn: pos.turn, moves,
    rows: null, selected: null, depth: pieceDepth(moves.length),
  };
  if (!moves.length) {
    renderBoard();
    renderPiecePanel(pieceTitle() + ' has no legal moves in this position.');
    return;
  }
  const token = ++pieceToken;
  renderBoard();
  renderPiecePanel();
  try {
    let res = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await chrome.runtime.sendMessage({
        type: 'analyze', fen: view.fen, depth: pieceSel.depth,
        multipv: moves.length, searchmoves: moves.map(m => m.uci), noStore: true,
      });
      if (token !== pieceToken || !pieceSel || pieceSel.fen !== view.fen) return;
      if (!res || !res.ok) throw new Error((res && res.error) || 'No engine response');
      if (!res.result.superseded) break;
    }
    const byMove = {};
    (res.result.lines || []).forEach(l => { byMove[l.move] = l; });
    const rows = moves.map(m => Object.assign({}, m, byMove[m.uci] || { evalCp: null, mate: null, pv: [] }));
    rows.sort((a, b) => {
      const ca = evalCpOf(a), cb = evalCpOf(b);
      if (ca === null) return 1;
      if (cb === null) return -1;
      return pieceSel.turn === 'w' ? cb - ca : ca - cb;
    });
    pieceSel.rows = rows;
    pieceSel.selected = rows[0].uci;
    renderBoard();
    renderPiecePanel();
    setEvalBar(rows[0]);
  } catch (e) {
    if (token !== pieceToken) return;
    renderPiecePanel('Error: ' + e.message);
  }
}

// ---------- FEN ----------
async function analyzeFen(fen) {
  let pos;
  try { pos = C.parseFen(fen); } catch (e) { $('result').textContent = 'Error: ' + e.message; return; }
  fen = C.toFen(pos);
  clearPieceSelection(false);
  game = null; analyses = []; ply = 0;
  $('moveList').style.display = 'none'; $('legend').style.display = 'none'; $('summary').textContent = '';
  view = { fen, bestmove: null, lastFrom: null, lastTo: null, label: (pos.turn === 'w' ? 'White' : 'Black') + ' to move' };
  renderBoard();
  $('result').textContent = 'Calculating…';
  try {
    const r = await analyze(fen, +$('depth').value, 12000);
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
  clearPieceSelection(false);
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
      analyses[i] = await analyze(fen, depth, 8000);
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
