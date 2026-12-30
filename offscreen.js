// Stockfish 19 lite-single WASM worker host (offscreen document).
let engine = null;
let ready = null;
let current = null; // running request
let queued = null;  // latest waiting request (older waiting ones are superseded)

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

function supersededResult(req) {
  return {
    bestmove: null, depth: 0, evalCp: null, mate: null, pv: [], lines: [],
    turn: req.fen.split(' ')[1] || 'w', superseded: true,
  };
}

function stopCurrent() {
  if (current && engine && !current.stopSent) {
    current.stopSent = true;
    engine.postMessage('stop');
  }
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
    const done = current;
    current = null;
    clearTimeout(done.timer);
    const turn = done.fen.split(' ')[1] || 'w';
    // Convert scores from side-to-move perspective to White perspective
    const conv = (v) => (v === null || v === undefined ? null : (turn === 'b' ? -v : v));
    const lines = [...done.lines.values()]
      .sort((a, b) => a.multipv - b.multipv)
      .map(l => ({
        multipv: l.multipv, depth: l.depth, move: l.move,
        evalCp: conv(l.scoreCp), mate: conv(l.mate), pv: l.pv,
      }));
    if (engine) engine.postMessage('setoption name MultiPV value 1');
    done.resolve({
      bestmove,
      depth: done.best.depth || 0,
      evalCp: conv(done.best.scoreCp), mate: conv(done.best.mate),
      pv: done.best.pv || [],
      lines,
      turn,
      superseded: !!done.wasSuperseded,
    });
    // Only now start the queued search: starting it after a fixed delay
    // (the old code waited 60 ms) let the stopped search's bestmove line
    // resolve the NEW request with the OLD position's move.
    if (queued) {
      const next = queued;
      queued = null;
      start(next);
    }
  }
}

async function start(req) {
  try {
    await startEngine();
  } catch (e) {
    req.resolve(supersededResult(req));
    throw e;
  }
  if (current) { // another request started while the engine was loading
    if (queued && queued !== req) queued.resolve(supersededResult(queued));
    queued = req;
    current.wasSuperseded = true;
    stopCurrent();
    return;
  }
  current = req;
  engine.postMessage('setoption name MultiPV value ' + req.multipv);
  engine.postMessage('position fen ' + req.fen);
  engine.postMessage('go depth ' + req.depth +
    (req.searchmoves.length ? ' searchmoves ' + req.searchmoves.join(' ') : ''));
  const cap = req.maxTimeMs || (req.multipv > 1 ? 35000 : 20000);
  req.timer = setTimeout(stopCurrent, cap);
}

function analyze(fen, depth, opts) {
  opts = opts || {};
  const req = {
    resolve: null,
    fen,
    depth: Math.max(1, Math.min(30, depth || 18)),
    multipv: Math.max(1, Math.min(64, opts.multipv || 1)),
    searchmoves: (opts.searchmoves || []).filter(m => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)),
    maxTimeMs: opts.maxTimeMs || 0,
    best: { depth: 0, scoreCp: null, mate: null, pv: [] },
    lines: new Map(),
    timer: null,
    stopSent: false,
    wasSuperseded: false,
  };
  return new Promise((resolve) => {
    req.resolve = resolve;
    if (current) {
      // Latest request wins; the running search is stopped and its result
      // is flagged superseded so callers retry instead of showing it.
      if (queued) queued.resolve(supersededResult(queued));
      queued = req;
      current.wasSuperseded = true;
      stopCurrent();
    } else {
      start(req).catch(() => {});
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'engine-analyze') {
    analyze(msg.fen, msg.depth, {
      multipv: msg.multipv, searchmoves: msg.searchmoves, maxTimeMs: msg.maxTimeMs,
    })
      .then(result => sendResponse({ ok: true, result }))
      .catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg.type === 'engine-stop-inner') stopCurrent();
});
