// Service worker: runs the Stockfish engine in an offscreen document and relays messages.
let offscreenReady = null;

async function ensureOffscreen() {
  if (offscreenReady) return offscreenReady;
  offscreenReady = (async () => {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
    }).catch(() => []);
    if (!existing.length) {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['WORKERS'],
        justification: 'Run the Stockfish WASM engine worker',
      });
    }
  })();
  try { await offscreenReady; } catch (e) { offscreenReady = null; throw e; }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'analyze') {
    (async () => {
      try {
        await ensureOffscreen();
        const res = await chrome.runtime.sendMessage({
          type: 'engine-analyze', fen: msg.fen, depth: msg.depth || 18,
          multipv: msg.multipv || 1, searchmoves: msg.searchmoves || [],
          maxTimeMs: msg.maxTimeMs || 0,
        });
        if (res && res.ok && !msg.noStore && !(res.result && res.result.superseded)) {
          await chrome.storage.local.set({ lastResult: { ...res.result, fen: msg.fen, at: Date.now() } });
        }
        sendResponse(res);
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message || e) });
      }
    })();
    return true; // async response
  }
  if (msg.type === 'engine-stop') {
    chrome.runtime.sendMessage({ type: 'engine-stop-inner' }).catch(() => {});
  }
});
