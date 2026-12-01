// A tiny timeline. The film is a list of scenes; every element says when it comes in and goes
// out, relative to its scene. film.seek(t) puts the whole page into the state of time t and
// resolves when the frame is ready (footage frames decoded), so the renderer can take frames
// one by one at any speed and always get the same film.
(() => {
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const easeOut = (p) => 1 - Math.pow(1 - p, 3);
  const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const FPS = 30;

  const scenes = [...document.querySelectorAll('.scene')].map((node) => {
    const start = Number(node.dataset.start), end = Number(node.dataset.end);
    const els = [...node.querySelectorAll('.el')].map((el) => ({
      el,
      at: Number(el.dataset.at ?? 0), // seconds after the scene starts
      out: el.dataset.out === undefined ? null : Number(el.dataset.out),
      dur: Number(el.dataset.dur ?? 0.6),
      anim: el.dataset.anim ?? 'up',
      // counters: <span data-count="10,72.5" data-decimals="1"> counts while the element comes in
      counters: [...el.querySelectorAll('[data-count]')].map((c) => ({ c, from: Number(c.dataset.count.split(',')[0]), to: Number(c.dataset.count.split(',')[1]), decimals: Number(c.dataset.decimals ?? 0), delay: Number(c.dataset.delay ?? 0), dur: Number(c.dataset.countdur ?? 1.2) })),
      // typewriter: data-type="1" reveals the text character by character over data-typedur
      type: el.dataset.type ? { text: el.textContent, dur: Number(el.dataset.typedur ?? 1.5) } : null,
      // footage: data-clip="name" data-map='[[sceneTime, clipTime], ...]' (piecewise linear)
      // optional camera: data-zoom='[[sceneTime, scale, centreX, centreY], ...]' in footage pixels
      clip: el.dataset.clip ? { name: el.dataset.clip, map: JSON.parse(el.dataset.map), img: el.querySelector('img'), frames: Number(el.dataset.frames ?? 0), zoom: el.dataset.zoom ? JSON.parse(el.dataset.zoom) : null, size: (el.dataset.size ?? '1282x800').split('x').map(Number) } : null,
    }));
    return { node, start, end, fade: Number(node.dataset.fade ?? 0.5), els };
  });
  const total = Math.max(...scenes.map((s) => s.end));
  const bar = document.getElementById('bar');

  function clipTime(map, t) {
    if (t <= map[0][0]) return map[0][1];
    for (let i = 1; i < map.length; i++) {
      if (t <= map[i][0]) {
        const [t0, c0] = map[i - 1], [t1, c1] = map[i];
        return c0 + ((t - t0) / Math.max(1e-6, t1 - t0)) * (c1 - c0);
      }
    }
    return map[map.length - 1][1];
  }

  async function seek(t) {
    const waits = [];
    if (bar) bar.style.width = (clamp(t / total) * 1920).toFixed(1) + 'px';
    for (const s of scenes) {
      const local = t - s.start;
      const visible = t >= s.start - 0.001 && t < s.end;
      if (!visible) {
        s.node.style.opacity = '0';
        s.node.style.visibility = 'hidden';
        continue;
      }
      s.node.style.visibility = 'visible';
      const fadeIn = s.fade ? clamp(local / s.fade) : 1;
      const fadeOut = s.fade ? clamp((s.end - t) / s.fade) : 1;
      s.node.style.opacity = String(Math.min(fadeIn, fadeOut));
      for (const e of s.els) {
        const pin = clamp((local - e.at) / e.dur);
        const pout = e.out === null ? 0 : clamp((local - e.out) / 0.4);
        const p = easeOut(pin);
        let opacity = p * (1 - pout);
        let transform = '';
        if (e.anim === 'up') transform = `translateY(${((1 - p) * 36 - pout * 20).toFixed(2)}px)`;
        else if (e.anim === 'left') transform = `translateX(${((1 - p) * 60).toFixed(2)}px)`;
        else if (e.anim === 'scale') transform = `scale(${(0.94 + 0.06 * p).toFixed(4)})`;
        else if (e.anim === 'pop') transform = `scale(${(0.6 + 0.4 * easeInOut(pin)).toFixed(4)})`;
        else if (e.anim === 'none') opacity = local >= e.at && (e.out === null || local < e.out) ? 1 : 0;
        e.el.style.opacity = opacity.toFixed(4);
        e.el.style.transform = transform;
        for (const k of e.counters) {
          const q = easeInOut(clamp((local - e.at - k.delay) / k.dur));
          k.c.textContent = (k.from + (k.to - k.from) * q).toFixed(k.decimals);
        }
        if (e.type) {
          const chars = [...e.type.text];
          e.el.textContent = chars.slice(0, Math.round(chars.length * clamp((local - e.at) / e.type.dur))).join('');
        }
        if (e.clip && e.clip.img) {
          const ct = clipTime(e.clip.map, local);
          let frame = Math.max(1, Math.round(ct * FPS) + 1);
          if (e.clip.frames) frame = Math.min(frame, e.clip.frames);
          if (e.clip.zoom) {
            // Move the camera: keep the chosen point of the footage in the middle of the frame.
            const z = e.clip.zoom;
            let k = [z[0][1], z[0][2], z[0][3]];
            for (let i = 1; i < z.length; i++) {
              if (local >= z[i][0]) k = [z[i][1], z[i][2], z[i][3]];
              else {
                const q = easeInOut(clamp((local - z[i - 1][0]) / Math.max(1e-6, z[i][0] - z[i - 1][0])));
                k = [1, 2, 3].map((j) => z[i - 1][j] + (z[i][j] - z[i - 1][j]) * q);
                break;
              }
            }
            const boxW = e.el.clientWidth, boxH = e.el.clientHeight;
            const base = boxW / e.clip.size[0];
            const tx = clamp(boxW / 2 - k[1] * base * k[0], boxW - boxW * k[0], 0);
            const ty = clamp(boxH / 2 - k[2] * base * k[0], boxH - boxH * k[0], 0);
            e.clip.img.style.transformOrigin = '0 0';
            e.clip.img.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${k[0].toFixed(4)})`;
          }
          const src = `frames/${e.clip.name}/${String(frame).padStart(5, '0')}.jpg`;
          if (e.clip.img.dataset.src !== src) {
            e.clip.img.dataset.src = src;
            waits.push(new Promise((resolve) => {
              e.clip.img.onload = e.clip.img.onerror = () => resolve();
              e.clip.img.src = src;
            }).then(() => e.clip.img.decode().catch(() => {})));
          }
        }
      }
    }
    await Promise.all(waits);
    await document.fonts.ready;
  }

  window.film = { seek, total, fps: FPS };
  // Opened in a browser by hand: play it in real time (?t=12 starts at second 12).
  if (!navigator.webdriver) {
    const t0 = performance.now() - Number(new URLSearchParams(location.search).get('t') ?? 0) * 1000;
    const tick = () => seek(((performance.now() - t0) / 1000) % total).then(() => requestAnimationFrame(tick));
    tick();
  }
})();
