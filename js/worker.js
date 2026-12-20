import { Analyzer } from './search.js';

let stop = false;
self.onmessage = e => {
  const msg = e.data;
  if (msg.type === 'stop') { stop = true; return; }
  if (msg.type !== 'analyze') return;
  stop = false;
  let analyzer;
  try { analyzer = new Analyzer(msg.snapshot, msg.seed || 12345); }
  catch (err) { self.postMessage({ type: 'error', message: String(err && err.stack || err) }); return; }
  const end = Date.now() + msg.timeMs;
  const tick = () => {
    try {
      const s = analyzer.step(250);
      const done = stop || Date.now() >= end;
      self.postMessage({ type: done ? 'done' : 'progress', summary: s, remainingMs: Math.max(0, end - Date.now()) });
      if (!done) setTimeout(tick, 0);
    } catch (err) {
      self.postMessage({ type: 'error', message: String(err && err.stack || err) });
    }
  };
  tick();
};
