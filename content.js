// Reads the Chess.com board, builds a FEN, and shows the Stockfish best move with an arrow.
(function () {
  'use strict';
  const C = window.ChessLogic;
  const PIECE_NAME = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' };
  let enabled = true, depth = 18, lastFen = '', analyzing = false, panel, svg;
  let analyzingFen = '', stopSentForFen = '';
  // Previous distinct board seen, for side-to-move inference (see chess.js inferTurn)
  let boardState = { key: '', pieces: null, turn: null, priorPieces: null, priorTurn: null };
  let lastNormal = null;  // {fen, html, result}
  let pieceMode = null;   // {fen, square, piece, turn, moves, rows, selected, depth}
  let pieceToken = 0;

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

  // --- Side-to-move signals (combined in ChessLogic.inferTurn) ---
  // The old code trusted only the move-list ply count, falling back to the
  // clock and finally to White. If the move-list selector matched a
  // duplicated list (ply always even) or matched nothing and the clock
  // class did not contain active/turn, it always said White — so Black's
  // best move never appeared. Now every signal votes.
  function highlightSignals(board) {
    const out = [];
    board.querySelectorAll('.highlight').forEach((el) => {
      const cls = [...el.classList];
      if (cls.some(c => /premove|selected/.test(c))) return;
      const sq = cls.find(c => /^square-\d{2}$/.test(c));
      if (!sq) return;
      out.push({
        square: 'abcdefgh'[+sq[7] - 1] + sq[8],
        check: cls.some(c => /check/.test(c)),
      });
    });
    return out;
  }

  function clockTurn(board) {
    // Only real clock components, not every nested [class*="clock"] element.
    const clocks = document.querySelectorAll('.clock-component, [class*="clock-component"]');
    for (const c of clocks) {
      const cls = typeof c.className === 'string' ? c.className : '';
      if (!/(player-turn|clock-turn|clock-active|active|turn)/.test(cls)) continue;
      if (/\bclock-white\b/.test(cls)) return 'w';
      if (/\bclock-black\b/.test(cls)) return 'b';
      const bottom = c.getBoundingClientRect().top > board.getBoundingClientRect().top + board.offsetHeight / 2;
      const myColor = isFlipped(board) ? 'b' : 'w';
      return bottom ? myColor : (myColor === 'w' ? 'b' : 'w');
    }
    return null;
  }

  function moveListPly() {
    // Count SAN leaf nodes inside ONE visible move-list container.
    // Counting across the whole page double-counts duplicated lists
    // (ply always even => always White to move).
    const containers = [...document.querySelectorAll(
      '.vertical-move-list, .move-list, [class*="move-list"]'
    )].filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    let best = null;
    for (const box of containers) {
      const leafTexts = [...box.querySelectorAll('[class*="node"]')]
        .filter(el => !el.querySelector('[class*="node"]'))
        .map(el => el.textContent.trim());
      const ply = C ? C.countSanTexts(leafTexts) : leafTexts.filter(Boolean).length;
      if (best === null || ply > best) best = ply;
    }
    return best; // null = no visible move list
  }

  function sideToMove(board, pieces) {
    const key = Object.keys(pieces).sort().map(k => k + pieces[k]).join(' ');
    if (boardState.key !== key) {
      boardState.priorPieces = boardState.pieces;
      boardState.priorTurn = boardState.turn;
      boardState.key = key;
      boardState.pieces = pieces;
    }
    const result = C.inferTurn({
      pieces,
      highlights: highlightSignals(board),
      clockTurn: clockTurn(board),
      moveListPly: moveListPly(),
      prevPieces: boardState.priorPieces,
      prevTurn: boardState.priorTurn || boardState.turn,
    });
    boardState.turn = result.turn;
    return result.turn;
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
    return rows.join('/') + ' ' + sideToMove(board, pieces) + ' ' + (castle || '-') + ' - 0 1';
  }

  function ensureUi(board) {
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'sf-panel';
      panel.innerHTML = '<b>♞ Stockfish 19</b>' +
        '<div id="sf-evalbar"><div id="sf-evalfill"></div><div id="sf-evalscore">—</div></div>' +
        '<div id="sf-body">Looking for board…</div><div id="sf-piece"></div>' +
        '<div class="sf-hint">Click a piece of the side to move to analyze all its legal moves.</div>';
      document.body.appendChild(panel);
    }
    if (!board.dataset.sfClick) {
      board.dataset.sfClick = '1';
      board.addEventListener('click', onBoardClick);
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

  function drawArrows(board, arrows) {
    ensureUi(board);
    const flipped = isFlipped(board);
    const list = (arrows || []).filter(a => a.uci && a.uci.length >= 4 && a.uci !== '(none)');
    if (!list.length) { svg.innerHTML = ''; return; }
    let defs = '', body = '';
    list.forEach((a, i) => {
      const [x1, y1] = squareXY(a.uci.slice(0, 2), flipped);
      const [x2, y2] = squareXY(a.uci.slice(2, 4), flipped);
      defs += `<marker id="sf-head${i}" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto">
         <path d="M0,0 L4,2 L0,4 z" fill="${a.color}"/></marker>`;
      body += `<rect x="${x1 - 50}" y="${y1 - 50}" width="100" height="100" fill="rgba(255,213,79,.35)"/>
       <rect x="${x2 - 50}" y="${y2 - 50}" width="100" height="100" fill="rgba(255,213,79,.35)"/>
       <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${a.color}"
             stroke-width="${a.width || 16}" stroke-linecap="round" marker-end="url(#sf-head${i})"/>`;
    });
    svg.innerHTML = '<defs>' + defs + '</defs>' + body;
  }

  function drawArrow(board, uci) {
    drawArrows(board, uci ? [{ uci, color: 'rgba(21,128,61,.9)', width: 16 }] : []);
  }

  function evalCpOf(r) {
    if (!r) return null;
    if (r.mate !== null && r.mate !== undefined) return r.mate > 0 ? 1500 : -1500;
    return (r.evalCp === undefined ? null : r.evalCp);
  }
  function fmtEvalShort(r) {
    if (!r) return '—';
    if (r.mate !== null && r.mate !== undefined)
      return r.mate === 0 ? 'Checkmate' : (r.mate > 0 ? 'M' : '-M') + Math.abs(r.mate);
    if (r.evalCp === null || r.evalCp === undefined) return '—';
    return (r.evalCp >= 0 ? '+' : '') + (r.evalCp / 100).toFixed(2);
  }
  function setPanelEval(r) {
    const fill = document.getElementById('sf-evalfill');
    const score = document.getElementById('sf-evalscore');
    if (!fill || !score) return;
    const cp = evalCpOf(r);
    if (cp === null) { fill.style.width = '50%'; score.textContent = '—'; return; }
    fill.style.width = (50 + 50 * (2 / (1 + Math.exp(-cp / 350)) - 1)).toFixed(1) + '%';
    score.textContent = fmtEvalShort(r);
  }

  function normalHtml(r, fen) {
    const turn = (fen || '').split(' ')[1] === 'b' ? 'Black' : 'White';
    return turn + ' to move — Best move: <b>' + r.bestmove + '</b>' +
      (r.bestmove.length > 4 ? ' (promote ' + r.bestmove[4].toUpperCase() + ')' : '') +
      '<br>Eval: <b>' + fmtEval(r) + '</b> · depth ' + r.depth +
      (r.pv && r.pv.length > 1 ? '<br><span class="sf-pv">' + r.pv.slice(0, 6).join(' ') + '</span>' : '');
  }

  function restoreNormal(board) {
    pieceMode = null;
    pieceToken++;
    const el = document.getElementById('sf-piece');
    if (el) el.innerHTML = '';
    const fen = toFen(board);
    if (lastNormal && fen === lastNormal.fen) {
      document.getElementById('sf-body').innerHTML = lastNormal.html;
      setPanelEval(lastNormal.result);
      drawArrow(board, lastNormal.result.bestmove);
    } else {
      lastFen = '';
      tick();
    }
  }

  function pieceArrows() {
    if (!pieceMode.rows) return pieceMode.moves.map(m => ({ uci: m.uci, color: 'rgba(56,189,248,.55)', width: 9 }));
    return [...pieceMode.rows].reverse().map((r, i) => ({
      uci: r.uci,
      color: r.uci === pieceMode.selected ? 'rgba(249,115,22,.95)'
        : i === pieceMode.rows.length - 1 ? 'rgba(21,128,61,.95)' : 'rgba(56,189,248,.45)',
      width: r.uci === pieceMode.selected || i === pieceMode.rows.length - 1 ? 17 : 9,
    }));
  }

  function renderPieceList(board, message) {
    const el = document.getElementById('sf-piece');
    if (!el) return;
    if (message) { el.innerHTML = '<div class="sf-piece-head">Piece analysis</div><div>' + message + '</div>'; return; }
    const title = (pieceMode.turn === 'w' ? 'White ' : 'Black ') +
      PIECE_NAME[pieceMode.piece.toUpperCase()] + ' on ' + pieceMode.square;
    if (!pieceMode.rows) {
      el.innerHTML = '<div class="sf-piece-head">' + title + '</div><div>Analyzing ' +
        pieceMode.moves.length + ' legal moves at depth ' + pieceMode.depth + '…</div>';
      return;
    }
    const bestCp = evalCpOf(pieceMode.rows[0]);
    let html = '<div class="sf-piece-head">' + title + ' — ' + pieceMode.rows.length + ' legal moves</div>' +
      '<table><tr><th>Move</th><th>Eval</th><th>Loss</th><th></th></tr>';
    pieceMode.rows.forEach((r, i) => {
      const cp = evalCpOf(r);
      let loss = '—';
      if (cp !== null && bestCp !== null)
        loss = i === 0 ? '0.00' : (((pieceMode.turn === 'w' ? bestCp - cp : cp - bestCp)) / 100).toFixed(2);
      html += '<tr class="sf-mv' + (i === 0 ? ' sf-bestrow' : '') +
        (r.uci === pieceMode.selected ? ' sf-selected' : '') + '" data-uci="' + r.uci + '">' +
        '<td><b>' + r.san + '</b></td><td>' + fmtEvalShort(r) + '</td><td>' + loss + '</td>' +
        '<td>' + (i === 0 ? '<span class="sf-badge">Best</span>' : '') + '</td></tr>';
    });
    el.innerHTML = html + '</table><div class="sf-pv">Depth ' + pieceMode.depth +
      ' · click a move to see its arrow · click an empty square to go back</div>';
    el.querySelectorAll('tr.sf-mv').forEach(tr => tr.onclick = () => {
      pieceMode.selected = tr.dataset.uci;
      const row = pieceMode.rows.find(r => r.uci === tr.dataset.uci);
      drawArrows(board, pieceArrows());
      renderPieceList(board);
      if (row) setPanelEval(row);
    });
  }

  async function onBoardClick(e) {
    if (!enabled || !C) return;
    const board = e.currentTarget;
    const rect = board.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return;
    const dispFile = Math.floor(x / rect.width * 8);
    const dispRow = Math.floor(y / rect.height * 8); // 0 = top row
    const flipped = isFlipped(board);
    const file = flipped ? 7 - dispFile : dispFile;
    const rank = flipped ? dispRow : 7 - dispRow; // rank 0 = rank 1
    const sq = 'abcdefgh'[file] + (rank + 1);
    const fen = toFen(board);
    if (!fen) return;
    let pos;
    try { pos = C.parseFen(fen); } catch (err) { return; }
    const piece = pos.board[C.sqIndex(sq)];
    ensureUi(board);
    if (!piece || (piece === piece.toUpperCase()) !== (pos.turn === 'w')) {
      if (pieceMode) restoreNormal(board);
      return;
    }
    if (pieceMode && pieceMode.square === sq && pieceMode.fen === fen) { restoreNormal(board); return; }
    const moves = C.legalMoves(pos)
      .filter(m => C.sqName(m.from) === sq)
      .map(m => ({ uci: C.moveUci(m), san: C.moveToSan(pos, m), to: C.sqName(m.to) }));
    pieceMode = { fen, square: sq, piece, turn: pos.turn, moves, rows: null, selected: null,
                  depth: Math.min(depth, moves.length <= 6 ? 15 : moves.length <= 12 ? 13 : moves.length <= 20 ? 12 : 11) };
    lastFen = fen; // keep tick() from overwriting the piece view for this position
    if (!moves.length) {
      renderPieceList(board, (pos.turn === 'w' ? 'White ' : 'Black ') +
        PIECE_NAME[piece.toUpperCase()] + ' on ' + sq + ' has no legal moves.');
      return;
    }
    const token = ++pieceToken;
    drawArrows(board, pieceArrows());
    renderPieceList(board);
    try {
      let res = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        res = await chrome.runtime.sendMessage({
          type: 'analyze', fen, depth: pieceMode.depth,
          multipv: moves.length, searchmoves: moves.map(m => m.uci), noStore: true,
        });
        if (token !== pieceToken || !pieceMode || pieceMode.fen !== fen) return;
        if (!res || !res.ok) throw new Error((res && res.error) || 'No engine response');
        if (!res.result.superseded) break; // a newer search took the engine: retry
      }
      const byMove = {};
      (res.result.lines || []).forEach(l => { byMove[l.move] = l; });
      const rows = moves.map(m => Object.assign({}, m, byMove[m.uci] || { evalCp: null, mate: null, pv: [] }));
      rows.sort((a, b) => {
        const ca = evalCpOf(a), cb = evalCpOf(b);
        if (ca === null) return 1;
        if (cb === null) return -1;
        return pieceMode.turn === 'w' ? cb - ca : ca - cb;
      });
      pieceMode.rows = rows;
      pieceMode.selected = rows[0].uci;
      drawArrows(board, pieceArrows());
      renderPieceList(board);
      setPanelEval(rows[0]);
    } catch (err) {
      if (token === pieceToken) renderPieceList(board, 'Error: ' + err.message);
    }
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
    if (!fen) return;
    if (pieceMode && pieceMode.fen !== fen) {
      pieceMode = null; pieceToken++;
      const el = document.getElementById('sf-piece');
      if (el) el.innerHTML = '';
    }
    if (analyzing) {
      // Position changed mid-search (e.g. White moved and it is now
      // Black to move): stop the stale search instead of letting it run
      // to full depth and block the new side's analysis. The completion
      // handler below re-ticks for the current position.
      if (fen !== analyzingFen && stopSentForFen !== analyzingFen) {
        stopSentForFen = analyzingFen;
        chrome.runtime.sendMessage({ type: 'engine-stop' }).catch(() => {});
      }
      return;
    }
    if (fen === lastFen) return;
    if (pieceMode && pieceMode.fen === fen) { lastFen = fen; return; }
    lastFen = fen;
    analyzing = true;
    analyzingFen = fen;
    stopSentForFen = '';
    const turnLabel = fen.split(' ')[1] === 'b' ? 'Black' : 'White';
    document.getElementById('sf-body').textContent =
      'Calculating ' + turnLabel + ' best move… depth ' + depth;
    let retryNow = false;
    try {
      // Cap live-board search time so the other side's move is not missed
      // while a depth-18 search runs; partial-depth result is used.
      const res = await chrome.runtime.sendMessage(
        { type: 'analyze', fen, depth, maxTimeMs: 8000 });
      if (!res || !res.ok) throw new Error((res && res.error) || 'No engine response');
      const r = res.result;
      const currentFen = toFen(board);
      if (r.superseded || currentFen !== fen) {
        // Stale result: do not draw it and do not mark this position done.
        if (!(pieceMode && pieceMode.fen === currentFen)) lastFen = '';
        retryNow = true;
        return;
      }
      if (r.bestmove && r.bestmove !== '(none)') {
        lastNormal = { fen, html: normalHtml(r, fen), result: r };
        if (!pieceMode) {
          drawArrow(board, r.bestmove);
          document.getElementById('sf-body').innerHTML = lastNormal.html;
          setPanelEval(r);
        }
      } else {
        document.getElementById('sf-body').textContent = 'Game over / no legal move';
        if (svg) svg.innerHTML = '';
      }
    } catch (e) {
      document.getElementById('sf-body').textContent = 'Error: ' + e.message;
      lastFen = '';
      setTimeout(tick, 3000); // retry, but not in a tight loop
    } finally {
      analyzing = false;
      analyzingFen = '';
      if (retryNow) tick();
    }
  }

  function init() {
    setInterval(tick, 700);
    new MutationObserver(() => tick()).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    tick();
  }
})();
