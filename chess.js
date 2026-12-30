// Minimal chess logic: FEN parse/generate, legal move generation, SAN/PGN parsing.
// Board: array of 64, index 0 = a8 ... 63 = h1. Pieces: 'P','N','B','R','Q','K' white, lowercase black, null empty.
(function (global) {
  'use strict';
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const fileOf = i => i % 8, rankOf = i => 7 - Math.floor(i / 8); // rank 0 = rank1
  const idx = (f, r) => (7 - r) * 8 + f;
  const sqName = i => 'abcdefgh'[fileOf(i)] + (rankOf(i) + 1);
  const sqIndex = s => idx(s.charCodeAt(0) - 97, +s[1] - 1);
  const isWhite = p => p && p === p.toUpperCase();

  function parseFen(fen) {
    const parts = String(fen).trim().split(/\s+/);
    const rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('Invalid FEN: board must have 8 ranks');
    const board = new Array(64).fill(null);
    rows.forEach((row, ri) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) f += +ch;
        else if ('pnbrqkPNBRQK'.includes(ch)) { if (f > 7) throw new Error('Invalid FEN rank: ' + row); board[ri * 8 + f++] = ch; }
        else throw new Error('Invalid FEN character: ' + ch);
      }
      if (f !== 8) throw new Error('Invalid FEN rank: ' + row);
    });
    if (!board.includes('K') || !board.includes('k')) throw new Error('Invalid FEN: both kings are required');
    return {
      board,
      turn: parts[1] === 'b' ? 'b' : 'w',
      castling: parts[2] && parts[2] !== '-' ? parts[2] : '',
      ep: parts[3] && parts[3] !== '-' ? sqIndex(parts[3]) : -1,
      halfmove: +(parts[4] || 0), fullmove: +(parts[5] || 1),
    };
  }

  function toFen(pos) {
    const rows = [];
    for (let ri = 0; ri < 8; ri++) {
      let row = '', empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = pos.board[ri * 8 + f];
        if (!p) { empty++; continue; }
        if (empty) { row += empty; empty = 0; }
        row += p;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    return [rows.join('/'), pos.turn, pos.castling || '-', pos.ep >= 0 ? sqName(pos.ep) : '-', pos.halfmove, pos.fullmove].join(' ');
  }

  function attacked(board, sq, byWhite) {
    const f = fileOf(sq), r = rankOf(sq);
    // pawns
    const pr = byWhite ? r - 1 : r + 1;
    for (const df of [-1, 1]) {
      const pf = f + df;
      if (pf >= 0 && pf < 8 && pr >= 0 && pr < 8 && board[idx(pf, pr)] === (byWhite ? 'P' : 'p')) return true;
    }
    for (const [df, dr] of [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]]) {
      const nf = f + df, nr = r + dr;
      if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8 && board[idx(nf, nr)] === (byWhite ? 'N' : 'n')) return true;
    }
    for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
      if (!df && !dr) continue;
      const nf = f + df, nr = r + dr;
      if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8 && board[idx(nf, nr)] === (byWhite ? 'K' : 'k')) return true;
    }
    const rays = [
      [[[1,0],[-1,0],[0,1],[0,-1]], 'RQ'],
      [[[1,1],[1,-1],[-1,1],[-1,-1]], 'BQ'],
    ];
    for (const [dirs, kinds] of rays) {
      for (const [df, dr] of dirs) {
        let nf = f + df, nr = r + dr;
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const p = board[idx(nf, nr)];
          if (p) {
            if (isWhite(p) === byWhite && kinds.includes(p.toUpperCase())) return true;
            break;
          }
          nf += df; nr += dr;
        }
      }
    }
    return false;
  }

  function pseudoMoves(pos) {
    const moves = [], white = pos.turn === 'w';
    const add = (from, to, extra) => moves.push(Object.assign({ from, to, piece: pos.board[from], captured: pos.board[to] || null }, extra || {}));
    for (let i = 0; i < 64; i++) {
      const p = pos.board[i];
      if (!p || isWhite(p) !== white) continue;
      const f = fileOf(i), r = rankOf(i), t = p.toUpperCase();
      if (t === 'P') {
        const dir = white ? 1 : -1, startRank = white ? 1 : 6, promoRank = white ? 7 : 0;
        const pushPawn = (to, extra) => {
          if (rankOf(to) === promoRank) for (const pr of ['q', 'r', 'b', 'n']) add(i, to, Object.assign({ promotion: pr }, extra));
          else add(i, to, extra);
        };
        const one = idx(f, r + dir);
        if (r + dir >= 0 && r + dir < 8 && !pos.board[one]) {
          pushPawn(one);
          const two = idx(f, r + 2 * dir);
          if (r === startRank && !pos.board[two]) add(i, two, { double: true });
        }
        for (const df of [-1, 1]) {
          const nf = f + df, nr = r + dir;
          if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
          const to = idx(nf, nr), target = pos.board[to];
          if (target && isWhite(target) !== white) pushPawn(to);
          else if (to === pos.ep) add(i, to, { epCapture: true, captured: white ? 'p' : 'P' });
        }
      } else if (t === 'N' || t === 'K') {
        const deltas = t === 'N'
          ? [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]]
          : [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
        for (const [df, dr] of deltas) {
          const nf = f + df, nr = r + dr;
          if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
          const to = idx(nf, nr), target = pos.board[to];
          if (!target || isWhite(target) !== white) add(i, to);
        }
        if (t === 'K') {
          const home = white ? 0 : 7, enemy = !white;
          const rights = white ? ['K', 'Q'] : ['k', 'q'];
          if (i === idx(4, home) && !attacked(pos.board, i, enemy)) {
            if (pos.castling.includes(rights[0]) && !pos.board[idx(5, home)] && !pos.board[idx(6, home)]
                && pos.board[idx(7, home)] === (white ? 'R' : 'r')
                && !attacked(pos.board, idx(5, home), enemy) && !attacked(pos.board, idx(6, home), enemy))
              add(i, idx(6, home), { castle: 'K' });
            if (pos.castling.includes(rights[1]) && !pos.board[idx(3, home)] && !pos.board[idx(2, home)] && !pos.board[idx(1, home)]
                && pos.board[idx(0, home)] === (white ? 'R' : 'r')
                && !attacked(pos.board, idx(3, home), enemy) && !attacked(pos.board, idx(2, home), enemy))
              add(i, idx(2, home), { castle: 'Q' });
          }
        }
      } else {
        const dirs = t === 'B' ? [[1,1],[1,-1],[-1,1],[-1,-1]]
          : t === 'R' ? [[1,0],[-1,0],[0,1],[0,-1]]
          : [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
        for (const [df, dr] of dirs) {
          let nf = f + df, nr = r + dr;
          while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
            const to = idx(nf, nr), target = pos.board[to];
            if (!target) add(i, to);
            else { if (isWhite(target) !== white) add(i, to); break; }
            nf += df; nr += dr;
          }
        }
      }
    }
    return moves;
  }

  function applyMove(pos, m) {
    const board = pos.board.slice();
    const white = pos.turn === 'w';
    board[m.from] = null;
    if (m.epCapture) board[idx(fileOf(m.to), rankOf(m.from))] = null;
    board[m.to] = m.promotion ? (white ? m.promotion.toUpperCase() : m.promotion) : m.piece;
    if (m.castle) {
      const home = white ? 0 : 7;
      if (m.castle === 'K') { board[idx(5, home)] = board[idx(7, home)]; board[idx(7, home)] = null; }
      else { board[idx(3, home)] = board[idx(0, home)]; board[idx(0, home)] = null; }
    }
    let castling = pos.castling;
    const strip = chs => { for (const c of chs) castling = castling.replace(c, ''); };
    if (m.piece === 'K') strip('KQ');
    if (m.piece === 'k') strip('kq');
    if (m.from === idx(7, 0) || m.to === idx(7, 0)) strip('K');
    if (m.from === idx(0, 0) || m.to === idx(0, 0)) strip('Q');
    if (m.from === idx(7, 7) || m.to === idx(7, 7)) strip('k');
    if (m.from === idx(0, 7) || m.to === idx(0, 7)) strip('q');
    return {
      board, turn: white ? 'b' : 'w', castling,
      ep: m.double ? idx(fileOf(m.from), (rankOf(m.from) + rankOf(m.to)) / 2) : -1,
      halfmove: (m.piece.toUpperCase() === 'P' || m.captured) ? 0 : pos.halfmove + 1,
      fullmove: pos.fullmove + (white ? 0 : 1),
    };
  }

  function legalMoves(pos) {
    const white = pos.turn === 'w';
    return pseudoMoves(pos).filter(m => {
      const next = applyMove(pos, m);
      const king = next.board.indexOf(white ? 'K' : 'k');
      return !attacked(next.board, king, !white);
    });
  }

  const moveUci = m => sqName(m.from) + sqName(m.to) + (m.promotion || '');

  function moveToSan(pos, m) {
    if (m.castle) {
      const base = m.castle === 'K' ? 'O-O' : 'O-O-O';
      return base + suffix(pos, m);
    }
    const t = m.piece.toUpperCase();
    let san = '';
    if (t === 'P') {
      if (m.captured) san += 'abcdefgh'[fileOf(m.from)] + 'x';
      san += sqName(m.to);
      if (m.promotion) san += '=' + m.promotion.toUpperCase();
    } else {
      san += t;
      const others = legalMoves(pos).filter(x => x.piece === m.piece && x.to === m.to && x.from !== m.from);
      if (others.length) {
        const sameFile = others.some(x => fileOf(x.from) === fileOf(m.from));
        const sameRank = others.some(x => rankOf(x.from) === rankOf(m.from));
        if (!sameFile) san += 'abcdefgh'[fileOf(m.from)];
        else if (!sameRank) san += (rankOf(m.from) + 1);
        else san += sqName(m.from);
      }
      if (m.captured) san += 'x';
      san += sqName(m.to);
    }
    return san + suffix(pos, m);
  }

  function suffix(pos, m) {
    const next = applyMove(pos, m);
    const king = next.board.indexOf(next.turn === 'w' ? 'K' : 'k');
    if (!attacked(next.board, king, pos.turn === 'w')) return '';
    return legalMoves(next).length ? '+' : '#';
  }

  function parseSan(pos, rawSan) {
    const san = String(rawSan).trim().replace(/[!?]+$/, '');
    const clean = san.replace(/[+#]+$/, '');
    const legal = legalMoves(pos);
    if (/^(O-O|0-0)$/.test(clean) || /^(O-O-O|0-0-0)$/.test(clean)) {
      const side = clean.length <= 3 ? 'K' : 'Q';
      const m = legal.find(x => x.castle === side);
      if (!m) throw new Error('Illegal castling move: ' + rawSan);
      return m;
    }
    const match = clean.match(/^([KQRBN])?([a-h])?([1-8])?(x)?([a-h][1-8])(?:=([QRBN]))?$/);
    if (!match) throw new Error('Cannot parse move: ' + rawSan);
    const [, pieceLetter, disFile, disRank, , dest, promo] = match;
    const wantPiece = pieceLetter || 'P';
    const candidates = legal.filter(m =>
      m.piece.toUpperCase() === wantPiece &&
      sqName(m.to) === dest &&
      (promo ? (m.promotion || '').toUpperCase() === promo : !m.promotion) &&
      (!disFile || 'abcdefgh'[fileOf(m.from)] === disFile) &&
      (!disRank || String(rankOf(m.from) + 1) === disRank));
    if (candidates.length !== 1) throw new Error('Move "' + rawSan + '" matched ' + candidates.length + ' legal moves');
    return candidates[0];
  }

  // Parse PGN text -> { headers, startFen, moves: [{san, uci, fenBefore, fenAfter, color, moveNumber}] }
  function parsePgn(text) {
    const headers = {};
    const headerRe = /\[(\w+)\s+"([^"]*)"\]/g;
    let hm;
    while ((hm = headerRe.exec(text))) headers[hm[1]] = hm[2];
    let body = text.replace(headerRe, ' ');
    body = body.replace(/\{[^}]*\}/g, ' ');          // comments
    body = body.replace(/;[^\n]*/g, ' ');            // line comments
    // remove variations (nested parentheses)
    let depth = 0, cleaned = '';
    for (const ch of body) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0) cleaned += ch;
    }
    body = cleaned.replace(/\$\d+/g, ' ');           // NAGs
    const tokens = body.split(/\s+/).filter(Boolean)
      .filter(t => !/^\d+\.(\.\.)?$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t))
      .map(t => t.replace(/^\d+\.+/, ''))            // "1.e4" style
      .filter(Boolean);
    if (!tokens.length) throw new Error('No moves found in PGN');
    let pos = parseFen(headers.FEN || START_FEN);
    const startFen = toFen(pos);
    const moves = [];
    for (const token of tokens) {
      const m = parseSan(pos, token);
      const fenBefore = toFen(pos);
      const san = moveToSan(pos, m);
      const next = applyMove(pos, m);
      moves.push({
        san, uci: moveUci(m), fenBefore, fenAfter: toFen(next),
        color: pos.turn, moveNumber: pos.fullmove,
        from: sqName(m.from), to: sqName(m.to),
      });
      pos = next;
    }
    return { headers, startFen, moves, finalFen: toFen(pos) };
  }

  function uciToSan(fen, uci) {
    if (!uci || uci === '(none)') return null;
    try {
      const pos = parseFen(fen);
      const m = legalMoves(pos).find(x => moveUci(x) === uci);
      return m ? moveToSan(pos, m) : uci;
    } catch (e) { return uci; }
  }

  function inCheck(pos, color) {
    const king = pos.board.indexOf(color === 'w' ? 'K' : 'k');
    return king >= 0 && attacked(pos.board, king, color !== 'w');
  }

  // --- Side-to-move inference for a scraped board (e.g. Chess.com) ---
  // pieces: map "file,rank" (1-8,1-8) -> piece char ('P' white, 'p' black).
  // No single DOM signal is reliable on Chess.com: the move list may be
  // duplicated/virtualized or use new class names, and the active-clock
  // class may not match. So combine independent signals and let a king
  // in check (a hard rule of legal positions) override everything.
  const SAN_RE = /^(O-O|O-O-O|0-0|0-0-0|[KQRBN]([a-h]|[1-8]|[a-h][1-8])?x?[a-h][1-8]|[a-h](x[a-h])?[1-8](=[QRBN])?)[+#]?[!?]*$/;
  function isSanText(text) {
    const first = String(text || '').trim().split(/\s+/)[0] || '';
    return SAN_RE.test(first);
  }
  function countSanTexts(texts) {
    return (texts || []).filter(isSanText).length;
  }

  function piecesToBoard(pieces) {
    const board = new Array(64).fill(null);
    for (const key of Object.keys(pieces || {})) {
      const [f, r] = key.split(',').map(Number);
      if (f >= 1 && f <= 8 && r >= 1 && r <= 8) board[idx(f - 1, r - 1)] = pieces[key];
    }
    return board;
  }

  // signals: { pieces, highlights: [{square:'e4', check:bool}], clockTurn,
  //            moveListPly (null = unknown), prevPieces, prevTurn }
  function inferTurn(signals) {
    const s = signals || {};
    const pieces = s.pieces || {};
    const board = piecesToBoard(pieces);
    // Hard constraint: in a legal position the king in check is to move.
    const whiteCheck = board.includes('K') && attacked(board, board.indexOf('K'), false);
    const blackCheck = board.includes('k') && attacked(board, board.indexOf('k'), true);
    if (whiteCheck !== blackCheck)
      return { turn: whiteCheck ? 'w' : 'b', source: 'check' };

    const votes = { w: 0, b: 0 };
    const add = (turn, weight) => { if (turn === 'w' || turn === 'b') votes[turn] += weight; };

    // Last-move highlight squares: the occupied one holds the piece that
    // just moved, so the other side is to move. A check highlight sits on
    // the king that must move.
    const highlights = (s.highlights || []).filter(h => h && /^[a-h][1-8]$/.test(h.square));
    for (const h of highlights) {
      if (!h.check) continue;
      const p = pieces[(h.square.charCodeAt(0) - 96) + ',' + h.square[1]];
      if (p) add(isWhite(p) ? 'w' : 'b', 4);
    }
    const occupied = highlights.filter(h => !h.check)
      .map(h => pieces[(h.square.charCodeAt(0) - 96) + ',' + h.square[1]])
      .filter(Boolean);
    if (occupied.length === 1) add(isWhite(occupied[0]) ? 'b' : 'w', 3);

    add(s.clockTurn, 2);
    if (s.moveListPly !== null && s.moveListPly !== undefined)
      add(s.moveListPly % 2 === 0 ? 'w' : 'b', s.moveListPly > 0 ? 2 : 1);

    // Board diff vs the previous distinct position we saw.
    if (s.prevPieces) {
      const arrived = new Set();
      let changed = false;
      const keys = new Set([...Object.keys(pieces), ...Object.keys(s.prevPieces)]);
      for (const key of keys) {
        if (pieces[key] === s.prevPieces[key]) continue;
        changed = true;
        if (pieces[key]) arrived.add(isWhite(pieces[key]) ? 'w' : 'b');
      }
      if (changed && arrived.size === 1)
        add(arrived.has('w') ? 'b' : 'w', 2);       // one side just moved
      else if (changed && arrived.size === 2)
        add(s.prevTurn, 1);                          // two plies (or navigation): weak
      else if (!changed)
        add(s.prevTurn, 1);                          // same board: stay stable
    }

    if (votes.w === 0 && votes.b === 0)
      return { turn: s.prevTurn === 'b' ? 'b' : 'w', source: 'default' };
    // Tie-break toward the stronger signals already weighted above; on an
    // exact tie prefer the clock/move-list result over the diff guess by
    // keeping White only when nothing says Black.
    return { turn: votes.b > votes.w ? 'b' : 'w', source: 'votes', votes };
  }

  global.ChessLogic = { START_FEN, parseFen, toFen, legalMoves, applyMove, parseSan, parsePgn, moveToSan, moveUci, uciToSan, sqName, sqIndex, fileOf, rankOf, inCheck, isSanText, countSanTexts, inferTurn };
})(typeof window !== 'undefined' ? window : globalThis);
