// Stockfish 19 lite-single WASM worker host (offscreen document).
let engine = null;
let ready = null;
let current = null; // {resolve, fen, best:{depth,score,mate,pv}}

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
    const cp = line.match(/ score cp (-?\d+)/);
    const mate = line.match(/ score mate (-?\d+)/);
    const pv = (line.match(/ pv (.+)$/) || [])[1] || '';
    if (depth >= (current.best.depth || 0)) {
      current.best = {
        depth,
        scoreCp: cp ? +cp[1] : null,
        mate: mate ? +mate[1] : null,
        pv: pv.trim().split(/\s+/),
      };
    }
  } else if (line.startsWith('bestmove')) {
    const bestmove = line.split(/\s+/)[1] || null;
    const turn = current.fen.split(' ')[1] || 'w';
    // Convert score from side-to-move perspective to White perspective
    let evalCp = current.best.scoreCp, mate = current.best.mate;
    if (turn === 'b') { if (evalCp !== null) evalCp = -evalCp; if (mate !== null) mate = -mate; }
    const done = current;
    current = null;
    done.resolve({
      bestmove,
      depth: done.best.depth || 0,
      evalCp, mate,
      pv: done.best.pv || [],
      turn,
    });
  }
}

async function analyze(fen, depth) {
  await startEngine();
  if (current) { // stop the previous search
    const prev = current; current = null;
    engine.postMessage('stop');
    prev.resolve({ bestmove: null, depth: prev.best.depth || 0, evalCp: null, mate: null, pv: [], turn: fen.split(' ')[1], superseded: true });
    await new Promise(r => setTimeout(r, 60));
  }
  return new Promise((resolve) => {
    current = { resolve, fen, best: { depth: 0, scoreCp: null, mate: null, pv: [] } };
    engine.postMessage('ucinewgame');
    engine.postMessage('position fen ' + fen);
    engine.postMessage('go depth ' + Math.max(1, Math.min(30, depth || 18)));
    setTimeout(() => { if (current && current.resolve === resolve) engine.postMessage('stop'); }, 20000);
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'engine-analyze') {
    analyze(msg.fen, msg.depth)
      .then(result => sendResponse({ ok: true, result }))
      .catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg.type === 'engine-stop-inner' && engine) engine.postMessage('stop');
});
