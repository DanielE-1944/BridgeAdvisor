/* The DDS double dummy solver (Bo Haglund & Soren Hein, Apache 2.0), the same C++ code as in the Android app. */
self.loadDds = async function (bytes) {
  let ex;
  const view = () => new DataView(ex.memory.buffer);
  // The solver asks the system for very little: the clock, and its (unused) text output.
  const sys = {
    clock_time_get(id, p, at) { view().setBigUint64(at, BigInt(Math.round(performance.now() * 1e6)), true); return 0; },
    clock_res_get(id, at) { view().setBigUint64(at, 1000n, true); return 0; },
    environ_sizes_get(a, b) { view().setUint32(a, 0, true); view().setUint32(b, 0, true); return 0; },
    fd_write(fd, iov, n, at) { let s = 0; for (let i = 0; i < n; i++) s += view().getUint32(iov + 8 * i + 4, true); view().setUint32(at, s, true); return 0; },
    fd_prestat_get: () => 8,
    proc_exit(c) { throw new Error('solver stopped ' + c); }
  };
  const wasi = new Proxy(sys, { get: (o, k) => o[k] || (() => k.startsWith('environ') ? 0 : 52) });
  const module = await WebAssembly.compile(bytes), imports = {};
  for (const i of WebAssembly.Module.imports(module)) (imports[i.module] ??= {})[i.name] = wasi[i.name];
  ex = (await WebAssembly.instantiate(module, imports)).exports;
  if (ex._initialize) ex._initialize();
  ex.wInit();
  const ints = (at, n) => Array.from(new Int32Array(ex.memory.buffer, at, n));
  const text = s => new Uint8Array(ex.memory.buffer, ex.wText(), 128).fill(0).set(new TextEncoder().encode(s.slice(0, 127)));
  const check = n => { if (n < 0) throw new Error('DDS ' + n); return n; };
  return {
    /** 20 numbers, strain * 4 + hand: the tricks of that declarer. */
    calcTable(pbn) { text(pbn); const rc = ex.wTable(); if (rc !== 1) throw new Error('DDS ' + rc); return ints(ex.wOut(), 20); },
    /** suit, rank, tricks for the side on lead - for every legal card. */
    solveLeads(pbn, trump, leader) { text(pbn); return ints(ex.wOut(), 3 * check(ex.wLeads(trump, leader))); },
    /** The same in the middle of a trick. cards: 16 bit masks, trick: suit, rank, suit, rank... */
    solvePosition(cards, trump, leader, trick) {
      new Int32Array(ex.memory.buffer, ex.wIn(), 24).set([...cards, ...trick]);
      return ints(ex.wOut(), 3 * check(ex.wPosition(trump, leader, trick.length / 2)));
    },
    memory: () => ex.memory.buffer.byteLength
  };
};
