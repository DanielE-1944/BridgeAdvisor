/* The solver runs here, so that the page never freezes. */
importScripts('engine.js', 'logic.js');
const ready = fetch('dds.wasm').then(r => { if (!r.ok) throw new Error('dds.wasm ' + r.status); return r.arrayBuffer(); }).then(loadDds);
ready.catch(() => {});
let running = 0;                                   // the long job that may continue
const pause = (() => {                             // lets a newer message in, without the delay of setTimeout
  const c = new MessageChannel();
  let go;
  c.port1.onmessage = () => go();
  return () => new Promise(r => { go = r; c.port2.postMessage(0); });
})();

async function long(id, steps) {
  running = id;
  for (const step of steps) {
    if (step) postMessage({ id, step });
    await pause();
    if (running !== id) return;
  }
}

onmessage = async e => {
  const { id, job, a } = e.data;
  if (job === 'stop') { running = 0; return; }
  try {
    const dds = await ready;
    if (job === 'table') postMessage({ id, step: dds.calcTable(a[0]) });
    if (job === 'leads') postMessage({ id, step: dds.solveLeads(a[0], a[1], a[2]) });
    if (job === 'play') await long(id, new Bridge.PlayEngine(a[0], a[1], dds).play(a[2]));
    if (job === 'advice') await long(id, new Bridge.RealAdvisor(Bridge.RealGame.fromState(a[0]), dds).run(a[1], a[2]));
  } catch (x) { postMessage({ id, error: x.message || String(x) }); }
};
