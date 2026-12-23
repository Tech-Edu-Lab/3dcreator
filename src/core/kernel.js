// 立体の足し算・引き算（Manifold という部品をつかう）。プログラムは HTML の中にうめこまれていて、ネット接続はいらない。

let ready = null, lib = null;

export function loadKernel() {
  if (!ready) {
    ready = Promise.all([import('manifold-3d'), import('manifold-3d/manifold.wasm')])
      .then(([js, wasm]) => js.default({ wasmBinary: wasm.default, locateFile: (f) => f }))
      .then((m) => { m.setup(); lib = m; return m; });
  }
  return ready;
}

export function kernel() { return lib; }

/** テスト（Node）用: 読みこみずみの部品をわたす */
export function setKernel(m) { lib = m; ready = Promise.resolve(m); }
