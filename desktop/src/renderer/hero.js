// 总览页顶部的粒子动画（canvas 2D，发光贴图 + 叠加混合）
//   idle      ：电脑周围一团带纵深的星环慢慢旋转；每隔一会儿朝手机方向射出一颗“信标”流星
//   connected ：多条光带从电脑流向手机（画面），带尾迹的数据包，到达手机溅出火花；少量绿色粒子反向（操作）
//   grace     ：琥珀色星环绕着手机旋转，电脑那边的粒子缓缓飘过去；手机外圈倒计时
//   error     ：红色粒子在电脑周围不安地抖动，连线断开
(function () {
  const PALETTE = {
    idle: ['#5b8dff', '#8a6bff', '#5fd2ff', '#b9c8ff'],
    connected: ['#57a6ff', '#8b6cff', '#4fe3d6', '#d8e4ff'],
    grace: ['#ffb24f', '#ff8a3d', '#ffd27a', '#fff0c8'],
    error: ['#ff5a64', '#ff8a7a', '#d94b5c', '#ffc2c2'],
  };

  // 预先画好的发光贴图（径向渐变），按颜色缓存
  const spriteCache = new Map();
  function sprite(color) {
    if (spriteCache.has(color)) return spriteCache.get(color);
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.12, color);
    grad.addColorStop(0.4, color + '66');
    grad.addColorStop(1, color + '00');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    spriteCache.set(color, c);
    return c;
  }

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  const Hero = {
    state: 'idle',
    graceProgress: 0,
    w: 0, h: 0, dpr: 1,
    orbit: [],      // 环绕粒子
    flow: [],       // 光带粒子
    comets: [],     // 流星 / 数据包
    sparks: [],     // 火花
    stars: [],
    lastComet: 0,
    lastPacket: 0,
    t0: performance.now(),
    last: performance.now(),

    init(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      new ResizeObserver(() => this.resize()).observe(canvas);
      this.resize();
      for (let i = 0; i < 140; i++) this.stars.push({ x: Math.random(), y: Math.random(), r: rand(0.3, 1.4), p: rand(0, 6.28), s: rand(0.3, 1.2) });
      this.rebuild();
      requestAnimationFrame((t) => this.frame(t));
    },

    resize() {
      const r = this.canvas.getBoundingClientRect();
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = r.width;
      this.h = r.height;
      this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
      this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
    },

    setState(state, graceProgress) {
      this.graceProgress = graceProgress || 0;
      if (state === this.state) return;
      this.state = state;
      this.rebuild();
    },

    rebuild() {
      const pal = PALETTE[this.state];
      this.orbit = [];
      const n = this.state === 'connected' ? 260 : this.state === 'error' ? 160 : 520;
      for (let i = 0; i < n; i++) {
        const ring = Math.random() < 0.7;
        this.orbit.push({
          th: rand(0, Math.PI * 2),
          r: ring ? rand(0.85, 1.25) : rand(0.4, 1.7),
          z: rand(-1, 1) * (ring ? 0.12 : 0.5),
          w: rand(0.25, 0.6) * (Math.random() < 0.5 ? 1 : 1),
          size: rand(0.6, 2.2),
          color: pick(pal),
          tw: rand(0, 6.28),
        });
      }
      this.flow = [];
      if (this.state === 'connected') {
        for (let i = 0; i < 420; i++) {
          this.flow.push({ u: Math.random(), lane: (Math.random() - 0.5) * 2, v: rand(0.12, 0.3), size: rand(0.6, 2), color: pick(pal), back: Math.random() < 0.1 });
        }
      }
      this.comets = [];
      this.sparks = [];
    },

    geometry() {
      const y = Math.max(70, this.h * 0.29);
      const pc = { x: this.w * 0.25, y };
      const phone = { x: this.w * 0.76, y };
      const R = Math.min(this.w * 0.3, this.h * 0.32);
      return { pc, phone, R };
    },

    curve(pc, phone, lane, u) {
      const cx = (pc.x + phone.x) / 2;
      const cy = pc.y - this.h * (0.12 + lane * 0.07);
      const a = 1 - u;
      return { x: a * a * pc.x + 2 * a * u * cx + u * u * phone.x, y: a * a * pc.y + 2 * a * u * cy + u * u * phone.y };
    },

    glow(x, y, size, color, alpha) {
      const s = size * 6;
      this.ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      this.ctx.drawImage(sprite(color), x - s / 2, y - s / 2, s, s);
    },

    roundRect(x, y, w, h, r) {
      const c = this.ctx;
      c.beginPath();
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    },

    // 玻璃质感的电脑 / 手机
    device(kind, x, y, scale, glowColor, dim, t) {
      const c = this.ctx;
      c.save();
      c.translate(x, y);
      c.scale(scale, scale);
      c.globalAlpha = dim;
      c.shadowColor = glowColor;
      c.shadowBlur = 40;
      const g = c.createLinearGradient(-60, -50, 60, 50);
      g.addColorStop(0, '#3f7dff');
      g.addColorStop(0.55, '#5d4cf0');
      g.addColorStop(1, '#8a47e6');
      if (kind === 'pc') {
        c.fillStyle = 'rgba(230,236,255,0.96)';
        this.roundRect(-64, -46, 128, 86, 12);
        c.fill();
        c.shadowBlur = 0;
        c.fillStyle = g;
        this.roundRect(-57, -39, 114, 72, 7);
        c.fill();
        // 屏幕上的窗口和流光
        c.fillStyle = 'rgba(255,255,255,0.22)';
        this.roundRect(-46, -29, 54, 34, 4);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.35)';
        this.roundRect(-46, -29, 54, 7, 3);
        c.fill();
        const sx = ((t * 40) % 200) - 100;
        const sg = c.createLinearGradient(sx - 30, -39, sx + 30, 33);
        sg.addColorStop(0, 'rgba(255,255,255,0)');
        sg.addColorStop(0.5, 'rgba(255,255,255,0.18)');
        sg.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = sg;
        this.roundRect(-57, -39, 114, 72, 7);
        c.fill();
        c.fillStyle = 'rgba(220,228,255,0.9)';
        c.beginPath();
        c.moveTo(-12, 40); c.lineTo(12, 40); c.lineTo(18, 58); c.lineTo(-18, 58); c.closePath();
        c.fill();
        this.roundRect(-38, 56, 76, 8, 4);
        c.fill();
      } else {
        c.fillStyle = 'rgba(230,236,255,0.96)';
        this.roundRect(-28, -54, 56, 108, 13);
        c.fill();
        c.shadowBlur = 0;
        c.fillStyle = g;
        this.roundRect(-23, -49, 46, 98, 9);
        c.fill();
        c.fillStyle = 'rgba(8,10,30,0.9)';
        this.roundRect(-9, -44, 18, 6, 3);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.25)';
        this.roundRect(-16, -30, 32, 22, 3);
        c.fill();
      }
      c.restore();
    },

    frame(now) {
      requestAnimationFrame((t) => this.frame(t));
      const c = this.ctx;
      if (!c || this.w < 4 || this.h < 4) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      const t = (now - this.t0) / 1000;
      const st = this.state;
      const pal = PALETTE[st];
      const { pc, phone, R } = this.geometry();

      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
      c.clearRect(0, 0, this.w, this.h);

      // 星云底色
      const neb = c.createRadialGradient(pc.x, pc.y, 0, pc.x, pc.y, R * 2.2);
      neb.addColorStop(0, st === 'grace' ? 'rgba(255,150,60,0.10)' : st === 'error' ? 'rgba(255,70,80,0.10)' : 'rgba(80,110,255,0.16)');
      neb.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = neb;
      c.fillRect(0, 0, this.w, this.h);

      c.globalCompositeOperation = 'lighter';
      // 星点（缓慢视差）
      for (const s of this.stars) {
        const a = 0.15 + 0.45 * (0.5 + 0.5 * Math.sin(t * s.s * 2 + s.p));
        const x = ((s.x + t * 0.004 * s.s) % 1) * this.w;
        this.glow(x, s.y * this.h, s.r * 0.6, '#c8d4ff', a * 0.6);
      }

      // 环绕粒子：带纵深的星环（后半圈先画，被设备挡住；前半圈后画）
      const center = st === 'grace' ? phone : pc;
      const tilt = 0.32;
      const orbitR = st === 'grace' ? R * 0.75 : R;
      const drawOrbit = (front) => {
        for (const p of this.orbit) {
          if (front === undefined) continue;
          const depth = Math.sin(p.th);
          if ((depth >= 0) !== front) continue;
          const rr = p.r * orbitR;
          let x = center.x + Math.cos(p.th) * rr;
          let y = center.y + depth * rr * tilt + p.z * rr;
          if (st === 'error') {
            x += Math.sin(t * 23 + p.tw) * 2;
            y += Math.cos(t * 19 + p.tw) * 2;
          }
          const k = 0.55 + 0.45 * (depth + 1) / 2;
          const tw = 0.6 + 0.4 * Math.sin(t * 3 + p.tw);
          this.glow(x, y, p.size * k, p.color, (st === 'error' ? 0.35 : 0.55) * k * tw);
        }
      };
      const speed = st === 'connected' ? 0.6 : st === 'error' ? 0.1 : st === 'grace' ? 0.35 : 0.45;
      for (const p of this.orbit) p.th += p.w * speed * dt;
      drawOrbit(false);

      // 连线 / 光带
      if (st === 'connected') {
        for (let l = -1; l <= 1; l += 0.5) {
          c.globalAlpha = 0.05;
          c.strokeStyle = '#7aa6ff';
          c.lineWidth = 18;
          c.beginPath();
          for (let u = 0; u <= 1.001; u += 0.05) {
            const q = this.curve(pc, phone, l, u);
            u === 0 ? c.moveTo(q.x, q.y) : c.lineTo(q.x, q.y);
          }
          c.stroke();
        }
        for (const p of this.flow) {
          p.u += (p.back ? -1 : 1) * p.v * dt;
          if (p.u > 1) { p.u = 0; this.burst(phone, 1, pal); }
          if (p.u < 0) p.u = 1;
          const q = this.curve(pc, phone, p.lane, p.u);
          const q2 = this.curve(pc, phone, p.lane, Math.max(0, Math.min(1, p.u - (p.back ? -0.025 : 0.025))));
          const fade = Math.sin(p.u * Math.PI);
          const col = p.back ? '#5dffb4' : p.color;
          c.globalAlpha = 0.5 * fade;
          c.strokeStyle = col;
          c.lineWidth = p.size * 0.8;
          c.beginPath(); c.moveTo(q2.x, q2.y); c.lineTo(q.x, q.y); c.stroke();
          this.glow(q.x, q.y, p.size, col, 0.8 * fade);
        }
        if (t - this.lastPacket > 0.22) {
          this.lastPacket = t;
          this.comets.push({ u: 0, lane: rand(-1, 1), v: rand(0.5, 0.8), color: pick(pal), size: rand(2.5, 4), target: 'phone' });
        }
      } else if (st === 'idle') {
        // 信标：朝手机方向射出的流星（表示“随时可以连”）
        if (t - this.lastComet > 1.7) {
          this.lastComet = t;
          this.comets.push({ u: 0, lane: rand(-0.6, 0.6), v: 0.45, color: pick(pal), size: 3.2, target: 'phone', soft: true });
        }
        // 很淡的虚线连线
        c.globalAlpha = 0.18;
        c.setLineDash([3, 9]);
        c.lineDashOffset = -t * 20;
        c.strokeStyle = '#9fb6ff';
        c.lineWidth = 1.5;
        c.beginPath();
        for (let u = 0; u <= 1.001; u += 0.05) {
          const q = this.curve(pc, phone, 0, u);
          u === 0 ? c.moveTo(q.x, q.y) : c.lineTo(q.x, q.y);
        }
        c.stroke();
        c.setLineDash([]);
      } else if (st === 'grace') {
        if (t - this.lastComet > 0.5) {
          this.lastComet = t;
          this.comets.push({ u: 0, lane: rand(-0.8, 0.8), v: 0.18, color: pick(pal), size: rand(1.5, 2.5), target: 'phone', soft: true });
        }
      } else {
        // 断开的连线
        c.globalAlpha = 0.35;
        c.strokeStyle = '#ff6a72';
        c.lineWidth = 2;
        c.setLineDash([10, 8]);
        c.beginPath();
        const a = this.curve(pc, phone, 0, 0.1), b = this.curve(pc, phone, 0, 0.42);
        c.moveTo(a.x, a.y); c.lineTo(b.x, b.y);
        const d = this.curve(pc, phone, 0, 0.58), e = this.curve(pc, phone, 0, 0.9);
        c.moveTo(d.x, d.y); c.lineTo(e.x, e.y);
        c.stroke();
        c.setLineDash([]);
      }

      // 流星 / 数据包（带长尾）
      this.comets = this.comets.filter((m) => m.u <= 1);
      for (const m of this.comets) {
        m.u += m.v * dt;
        const head = this.curve(pc, phone, m.lane, Math.min(1, m.u));
        for (let k = 1; k <= 12; k++) {
          const q = this.curve(pc, phone, m.lane, Math.max(0, m.u - k * 0.012));
          this.glow(q.x, q.y, m.size * (1 - k / 14), m.color, (m.soft ? 0.35 : 0.55) * (1 - k / 13));
        }
        this.glow(head.x, head.y, m.size * 1.4, '#ffffff', m.soft ? 0.6 : 0.9);
        if (m.u > 1 && !m.soft) this.burst(phone, 8, pal);
        if (m.u > 1 && m.soft && st === 'idle') this.burst(phone, 4, pal);
      }

      // 火花
      this.sparks = this.sparks.filter((s) => s.life > 0);
      for (const s of this.sparks) {
        s.life -= dt;
        s.x += s.vx * dt; s.y += s.vy * dt;
        s.vx *= 0.94; s.vy *= 0.94;
        this.glow(s.x, s.y, s.size, s.color, Math.max(0, s.life / s.max));
      }

      // 设备
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
      const sc = Math.max(0.55, Math.min(1.1, this.h / 400));
      const glowC = st === 'connected' ? 'rgba(90,150,255,0.95)' : st === 'grace' ? 'rgba(255,170,70,0.85)' : st === 'error' ? 'rgba(255,80,90,0.85)' : 'rgba(110,140,255,0.7)';
      this.device('pc', pc.x, pc.y, sc, glowC, 1, t);
      const pulse = st === 'connected' ? 1 : st === 'grace' ? 0.75 + 0.2 * Math.sin(t * 2.5) : st === 'idle' ? 0.42 + 0.1 * Math.sin(t * 1.5) : 0.3;
      this.device('phone', phone.x, phone.y, sc * 0.95, glowC, pulse, t);

      c.globalCompositeOperation = 'lighter';
      drawOrbit(true);

      // 保留中：手机外圈倒计时
      if (st === 'grace') {
        c.globalCompositeOperation = 'source-over';
        const rr = 72 * sc;
        c.globalAlpha = 1;
        c.lineWidth = 4;
        c.strokeStyle = 'rgba(255,255,255,0.10)';
        c.beginPath(); c.arc(phone.x, phone.y, rr, 0, Math.PI * 2); c.stroke();
        c.strokeStyle = '#ffb24f';
        c.shadowColor = '#ffb24f';
        c.shadowBlur = 14;
        c.lineCap = 'round';
        c.beginPath(); c.arc(phone.x, phone.y, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.001, 1 - this.graceProgress)); c.stroke();
        c.shadowBlur = 0;
        c.lineCap = 'butt';
      }
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
    },

    burst(at, n, pal) {
      for (let i = 0; i < n; i++) {
        const a = rand(0, Math.PI * 2), v = rand(30, 120);
        const life = rand(0.3, 0.8);
        this.sparks.push({ x: at.x + rand(-10, 10), y: at.y + rand(-20, 20), vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: rand(0.8, 1.8), color: pick(pal), life, max: life });
      }
      if (this.sparks.length > 400) this.sparks.splice(0, this.sparks.length - 400);
    },
  };

  window.Hero = Hero;
})();
