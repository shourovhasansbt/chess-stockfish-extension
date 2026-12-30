// Reads the Chess.com board, builds a FEN, and shows the Stockfish best move with an arrow.
(function () {
  'use strict';
  let enabled = true, depth = 18, lastFen = '', analyzing = false, panel, svg;

  chrome.storage.local.get(['enabled', 'depth'], (s) => {
    enabled = s.enabled !== false;
    depth = s.depth || 18;
    init();
  });
  chrome.storage.onChanged.addListener((c) => {
    if (c.enabled) { enabled = c.enabled.newValue !== false; lastFen = ''; tick(); }
    if (c.depth) { depth = c.depth.newValue || 18; lastFen = ''; tick(); }
  });

  function boardEl() {
    return document.querySelector('wc-chess-board, .board, chess-board, [class*="chess-board"]');
  }
  function isFlipped(board) {
    return board.classList.contains('flipped') ||
      board.getAttribute('flipped') !== null ||
      !!board.querySelector('.coordinates.flipped, [class*="flipped"]');
  }

  // Chess.com piece: <div class="piece wp square-51"> => white pawn e1 (file 5, rank 1)
  function readPieces(board) {
    const map = {};
    board.querySelectorAll('.piece').forEach((el) => {
      const cls = [...el.classList];
      const code = cls.find(c => /^[wb][kqrbnp]$/.test(c));
      const sq = cls.find(c => /^square-\d{2}$/.test(c));
      if (!code || !sq) return;
      const file = +sq[7], rank = +sq[8];
      if (file < 1 || file > 8 || rank < 1 || rank > 8) return;
      map[file + ',' + rank] = code[0] === 'w' ? code[1].toUpperCase() : code[1];
    });
    return map;
  }

  function sideToMove(board) {
    // From the move-list ply count: even = White to move
    const moves = document.querySelectorAll(
      '.vertical-move-list .node, .move-list .node, [class*="move-list"] [class*="node"], .moves .move .node'
    );
    const ply = [...moves].filter(m => m.textContent.trim()).length;
    if (ply > 0) return ply % 2 === 0 ? 'w' : 'b';
    // Fallback: whichever clock is active
    const clocks = document.querySelectorAll('.clock-component, [class*="clock"]');
    for (const c of clocks) {
      if (/active|turn/.test(c.className)) {
        const bottom = c.getBoundingClientRect().top > board.getBoundingClientRect().top + board.offsetHeight / 2;
        const myColor = isFlipped(board) ? 'b' : 'w';
        return bottom ? myColor : (myColor === 'w' ? 'b' : 'w');
      }
    }
    return 'w';
  }

  function toFen(board) {
    const pieces = readPieces(board);
    if (!Object.values(pieces).includes('K') || !Object.values(pieces).includes('k')) return null;
    let rows = [];
    for (let rank = 8; rank >= 1; rank--) {
      let row = '', empty = 0;
      for (let file = 1; file <= 8; file++) {
        const p = pieces[file + ',' + rank];
        if (!p) { empty++; continue; }
        if (empty) { row += empty; empty = 0; }
        row += p;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    // Castling rights: assumed if king/rook are on their home squares (approximation)
    let castle = '';
    if (pieces['5,1'] === 'K') { if (pieces['8,1'] === 'R') castle += 'K'; if (pieces['1,1'] === 'R') castle += 'Q'; }
    if (pieces['5,8'] === 'k') { if (pieces['8,8'] === 'r') castle += 'k'; if (pieces['1,8'] === 'r') castle += 'q'; }
    return rows.join('/') + ' ' + sideToMove(board) + ' ' + (castle || '-') + ' - 0 1';
  }

  function ensureUi(board) {
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'sf-panel';
      panel.innerHTML = '<b>♞ Stockfish 19</b><div id="sf-body">Looking for board…</div>';
      document.body.appendChild(panel);
    }
    if (!svg || !board.contains(svg)) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'sf-arrow';
      svg.setAttribute('viewBox', '0 0 800 800');
      board.appendChild(svg);
    }
  }

  function squareXY(sq, flipped) {
    let file = sq.charCodeAt(0) - 97, rank = +sq[1] - 1; // a1 = 0,0
    if (flipped) { file = 7 - file; rank = 7 - rank; }
    return [file * 100 + 50, (7 - rank) * 100 + 50];
  }

  function drawArrow(board, uci) {
    ensureUi(board);
    const flipped = isFlipped(board);
    const [x1, y1] = squareXY(uci.slice(0, 2), flipped);
    const [x2, y2] = squareXY(uci.slice(2, 4), flipped);
    const hl = (x, y) => `<rect x="${x - 50}" y="${y - 50}" width="100" height="100" fill="rgba(255,213,79,.55)"/>`;
    svg.innerHTML = hl(x1, y1) + hl(x2, y2) +
      `<defs><marker id="sf-head" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto">
         <path d="M0,0 L4,2 L0,4 z" fill="rgba(21,128,61,.9)"/></marker></defs>
       <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(21,128,61,.9)"
             stroke-width="16" stroke-linecap="round" marker-end="url(#sf-head)"/>`;
  }

  function fmtEval(r) {
    if (r.mate !== null && r.mate !== undefined) return (r.mate > 0 ? 'Mate in ' + r.mate + ' (White)' : 'Mate in ' + (-r.mate) + ' (Black)');
    if (r.evalCp === null || r.evalCp === undefined) return '—';
    const v = (r.evalCp / 100).toFixed(2);
    return (r.evalCp >= 0 ? '+' : '') + v + (r.evalCp >= 0 ? ' White' : ' Black');
  }

  async function tick() {
    const board = boardEl();
    if (!board) return;
    ensureUi(board);
    if (!enabled) { panel.style.display = 'none'; if (svg) svg.innerHTML = ''; return; }
    panel.style.display = '';
    const fen = toFen(board);
    if (!fen || fen === lastFen || analyzing) return;
    lastFen = fen;
    analyzing = true;
    document.getElementById('sf-body').textContent = 'Calculating… depth ' + depth;
    try {
      const res = await chrome.runtime.sendMessage({ type: 'analyze', fen, depth });
      if (fen !== lastFen) return; // position changed
      if (!res || !res.ok) throw new Error((res && res.error) || 'No engine response');
      const r = res.result;
      if (r.bestmove && r.bestmove !== '(none)') {
        drawArrow(board, r.bestmove);
        document.getElementById('sf-body').innerHTML =
          'Best move: <b>' + r.bestmove + '</b>' +
          (r.bestmove.length > 4 ? ' (promote ' + r.bestmove[4].toUpperCase() + ')' : '') +
          '<br>Eval: <b>' + fmtEval(r) + '</b> · depth ' + r.depth +
          (r.pv && r.pv.length > 1 ? '<br><span class="sf-pv">' + r.pv.slice(0, 6).join(' ') + '</span>' : '');
      } else {
        document.getElementById('sf-body').textContent = 'Game over / no legal move';
        if (svg) svg.innerHTML = '';
      }
    } catch (e) {
      document.getElementById('sf-body').textContent = 'Error: ' + e.message;
      lastFen = '';
    } finally { analyzing = false; }
  }

  function init() {
    setInterval(tick, 700);
    new MutationObserver(() => tick()).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    tick();
  }
})();
