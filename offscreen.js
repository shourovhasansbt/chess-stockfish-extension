// Stockfish 19 lite-single WASM worker host (offscreen document).
let engine = null;
let ready = null;
let current = null; // {resolve, fen, best, lines:Map, multipv}

function startEngine() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    engine = new Worker(chrome.runtime.getURL('stockfish.js'));
    const timer = setTimeout(() => reject(new Error('Engine start timeout')), 30000);
    engine.onmessage = (e) => {
      const line = String(e.data || '');
      if (line === 'uciok') {
        engine.postMessage('setoption name Threads value 1');
        engine.postMessage('setoption name Hash value 64');
        engine.postMessage('isready');
      } else if (line === 'readyok') {
        clearTimeout(timer);
        resolve();
      } else if (current) {
        handleLine(line);
      }
    };
    engine.onerror = (err) => { clearTimeout(timer); reject(new Error('Engine error: ' + err.message)); };
    engine.postMessage('uci');
  });
  ready.catch(() => { ready = null; engine = null; });
  return ready;
}

function handleLine(line) {
  if (!current) return;
  if (line.startsWith('info ') && line.includes(' pv ')) {
    const depth = +(line.match(/ depth (\d+)/) || [])[1] || 0;
    const multipv = +(line.match(/ multipv (\d+)/) || [])[1] || 1;
    const cp = line.match(/ score cp (-?\d+)/);
    const mate = line.match(/ score mate (-?\d+)/);
    const pv = ((line.match(/ pv (.+)$/) || [])[1] || '').trim().split(/\s+/).filter(Boolean);
    if (!pv.length) return;
    const prev = current.lines.get(multipv);
    if (!prev || depth >= prev.depth) {
      current.lines.set(multipv, {
        multipv, depth,
        scoreCp: cp ? +cp[1] : null,
        mate: mate ? +mate[1] : null,
        pv, move: pv[0],
      });
    }
    if (multipv === 1 && depth >= (current.best.depth || 0)) {
      current.best = current.lines.get(1);
    }
  } else if (line.startsWith('bestmove')) {
    const bestmove = line.split(/\s+/)[1] || null;
    const turn = current.fen.split(' ')[1] || 'w';
    // Convert scores from side-to-move perspective to White perspective
    const conv = (v) => (v === null || v === undefined ? null : (turn === 'b' ? -v : v));
    const lines = [...current.lines.values()]
      .sort((a, b) => a.multipv - b.multipv)
      .map(l => ({
        multipv: l.multipv, depth: l.depth, move: l.move,
        evalCp: conv(l.scoreCp), mate: conv(l.mate), pv: l.pv,
      }));
    const done = current;
    current = null;
    if (engine) engine.postMessage('setoption name MultiPV value 1');
    done.resolve({
      bestmove,
      depth: done.best.depth || 0,
      evalCp: conv(done.best.scoreCp), mate: conv(done.best.mate),
      pv: done.best.pv || [],
      lines,
      turn,
    });
  }
}

async function analyze(fen, depth, opts) {
  opts = opts || {};
  const multipv = Math.max(1, Math.min(64, opts.multipv || 1));
  const searchmoves = (opts.searchmoves || []).filter(m => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m));
  await startEngine();
  if (current) { // stop the previous search
    const prev = current; current = null;
    engine.postMessage('stop');
    prev.resolve({ bestmove: null, depth: prev.best.depth || 0, evalCp: null, mate: null, pv: [], lines: [], turn: fen.split(' ')[1], superseded: true });
    await new Promise(r => setTimeout(r, 60));
  }
  return new Promise((resolve) => {
    current = { resolve, fen, best: { depth: 0, scoreCp: null, mate: null, pv: [] }, lines: new Map(), multipv };
    engine.postMessage('ucinewgame');
    engine.postMessage('setoption name MultiPV value ' + multipv);
    engine.postMessage('position fen ' + fen);
    engine.postMessage('go depth ' + Math.max(1, Math.min(30, depth || 18)) +
      (searchmoves.length ? ' searchmoves ' + searchmoves.join(' ') : ''));
    setTimeout(() => { if (current && current.resolve === resolve) engine.postMessage('stop'); },
      multipv > 1 ? 35000 : 20000);
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'engine-analyze') {
    analyze(msg.fen, msg.depth, { multipv: msg.multipv, searchmoves: msg.searchmoves })
      .then(result => sendResponse({ ok: true, result }))
      .catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg.type === 'engine-stop-inner' && engine) engine.postMessage('stop');
});
