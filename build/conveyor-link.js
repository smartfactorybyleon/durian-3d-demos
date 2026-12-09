/* =========================================================
   货架 × 滚筒线 联动模块
   取下的榴莲飞入滚筒线上的塑料筐，筐沿线移动。
   ========================================================= */
(function () {
  'use strict';

  var started = false;

  function boot() {
    if (started) return;
    if (typeof THREE === 'undefined') return;
    if (typeof scene === 'undefined' || !scene) return;
    if (typeof state === 'undefined' || !state || !state.ready) return;
    started = true;
    build();
  }

  var wait = setInterval(boot, 120);
  setTimeout(function () { clearInterval(wait); }, 20000);

  /* ---------------- 规格 ---------------- */
  var CL = 3.30;              // 输送线长度
  var CW = 0.62;              // 宽度
  var X_LOW = -2.05;          // 低端（出料侧）x
  var SLOPE = 0.075;          // 坡度
  var Y_LOW = 0.20;
  var R = 0.046;              // 滚筒半径
  var PITCH = 0.092;
  var Z_C = 1.24;             // 输送线中心 z（货架正前方）
  var BASKET_D = 0.46;        // 塑料筐直径
  var LOAD_S = 1.95;          // 装载位（距低端）——货架正前方
var GATE_S = LOAD_S;        // 阻挡器位置
  var SPACING = 0.72;         // 筐最小间距

  var COS = 1 / Math.sqrt(1 + SLOPE * SLOPE);
  var SIN = SLOPE / Math.sqrt(1 + SLOPE * SLOPE);
  var TH = Math.atan(SLOPE);

  function topY(x) { return Y_LOW + (x - X_LOW) * SLOPE; }
  function posAt(s, up) {
    // s: 距低端的水平距离；up: 沿法线抬升
    var x = X_LOW + s;
    var y = topY(x);
    return new THREE.Vector3(x + (up || 0) * SIN, y + (up || 0) * COS, Z_C);
  }

  /* ---------------- 材质 ---------------- */
  var M = {
    frame: new THREE.MeshStandardMaterial({ color: 0x2b3746, roughness: 0.55, metalness: 0.72 }),
    leg:   new THREE.MeshStandardMaterial({ color: 0x232c38, roughness: 0.62, metalness: 0.66 }),
    roller:new THREE.MeshStandardMaterial({ color: 0xb9c4cf, roughness: 0.30, metalness: 0.90 }),
    stripe:new THREE.MeshStandardMaterial({ color: 0x6d7c8b, roughness: 0.5, metalness: 0.6 }),
    gate:  new THREE.MeshStandardMaterial({ color: 0xd7e04a, roughness: 0.5, metalness: 0.35 }),
    pad:   new THREE.MeshStandardMaterial({ color: 0x14181e, roughness: 0.9, metalness: 0.05 })
  };
  var BASKET_COLORS = [0x3f8ecb, 0x4aa3d8, 0x2f7cb8, 0x53aede, 0x3a86c4];

  var lineGroup = new THREE.Group();
  lineGroup.name = 'conveyor';
  var baskets = [];
  var flights = [];       // 飞行中的榴莲
  var gateOpen = false, gateT = 0, releaseTimer = 6;
  var rollerMesh = null, stripeMesh = null, rollerCount = 0, rollerPhi = 0;

  function addBox(g, w, h, d, mat, p) {
    var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.copy(p);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  }

  /* ---------------- 输送线几何 ---------------- */
  function buildLine() {
    var Ls = CL / COS;
    var railH = 0.062, railT = 0.03;
    var dC = R + 0.014;
    var zRail = CW / 2 + railT / 2;

    // 侧梁
    [-1, 1].forEach(function (sgn) {
      var p = posAt(CL / 2, -dC);
      p.z = Z_C + sgn * zRail;
      addBox(lineGroup, Ls + 0.04, railH, railT, M.frame, p).rotation.z = TH;
    });

    // 支腿
    var dB = dC + railH / 2;
    [0.06, 0.28, 0.5, 0.72, 0.94].forEach(function (f) {
      var x0 = X_LOW + f * CL;
      var top = topY(x0 - dB * SIN) - dB * COS;
      [-1, 1].forEach(function (sgn) {
        addBox(lineGroup, 0.042, top, 0.042, M.leg,
          new THREE.Vector3(x0, top / 2, Z_C + sgn * zRail));
        addBox(lineGroup, 0.11, 0.012, 0.11, M.pad,
          new THREE.Vector3(x0, 0.006, Z_C + sgn * zRail));
      });
      addBox(lineGroup, 0.032, 0.032, zRail * 2, M.leg,
        new THREE.Vector3(x0, Math.max(0.035, top * 0.45), Z_C));
    });

    // 滚筒
    rollerCount = Math.floor(CL / PITCH);
    var rg = new THREE.CylinderGeometry(R, R, CW, 18, 1);
    rg.rotateX(Math.PI / 2);
    rollerMesh = new THREE.InstancedMesh(rg, M.roller, rollerCount);
    rollerMesh.receiveShadow = true;
    rollerMesh.frustumCulled = false;

    var sg = new THREE.BoxGeometry(R * 0.55, R * 0.14, CW * 0.985);
    sg.translate(0, R * 0.97, 0);
    stripeMesh = new THREE.InstancedMesh(sg, M.stripe, rollerCount);
    stripeMesh.frustumCulled = false;

    lineGroup.add(rollerMesh, stripeMesh);

    // 末端挡板
    var end = new THREE.Group();
    end.position.copy(posAt(0.02, 0));
    end.rotation.z = TH;
    addBox(end, 0.012, 0.07, CW + 0.04, M.gate, new THREE.Vector3(0, 0.035, 0));
    lineGroup.add(end);

    // 阻挡器
    var gp = posAt(GATE_S, 0);
    gateGroup = new THREE.Group();
    gateGroup.position.copy(gp);
    gateGroup.rotation.z = TH;
    gatePlate = addBox(gateGroup, 0.03, 0.062, CW - 0.02, M.gate,
      new THREE.Vector3(0, 0.026, 0));
    lineGroup.add(gateGroup);
  }

  var gateGroup = null, gatePlate = null;

  /* ---------------- 塑料筐 ---------------- */
  var basketGeos = {};
  function basketGeo(D) {
    var key = D.toFixed(3);
    if (basketGeos[key]) return basketGeos[key];
    var lip = 0.05 * D;
    var rt = D / 2 - lip;
    var rb = 0.42 * D;
    var h = 0.7 * D;
    var t = Math.max(0.0012, 0.035 * D);
    var pts = [
      [0, 0], [rb, 0], [rt, h], [rt + lip, h],
      [rt + lip, h + lip * 0.6], [rt - t + lip * 0.2, h + lip * 0.6],
      [rb - t, t], [0, t]
    ].map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    var g = new THREE.LatheGeometry(pts, 40);
    basketGeos[key] = g;
    return g;
  }

  var basketIdSeq = 0;
  function makeBasket() {
    var id = ++basketIdSeq;
    var g = new THREE.Group();
    var mat = new THREE.MeshStandardMaterial({
      color: BASKET_COLORS[id % BASKET_COLORS.length],
      roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide
    });
    var body = new THREE.Mesh(basketGeo(BASKET_D), mat);
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    g.userData = { id: id, innerR: 0.42 * BASKET_D - 0.02, load: [] };
    lineGroup.add(g);
    return g;
  }

  function spawnBasket(s) {
    var mesh = makeBasket();
    var b = { s: s, v: 0, mesh: mesh, load: [], id: mesh.userData.id, released: false };
    baskets.push(b);
    return b;
  }

  /* ---------------- 榴莲入筐 ---------------- */
  function handoff(id, placement) {
    if (!placement || !placement.group) return false;
    var g = placement.group;

    // 选装在装载位上的那只筐（最接近 LOAD_S 且未放行）
    var target = null, best = 1e9;
    for (var i = 0; i < baskets.length; i++) {
      var b = baskets[i];
      if (b.released) continue;
      var d = Math.abs(b.s - LOAD_S);
      if (d < best) { best = d; target = b; }
    }
    if (!target) return false;

    flights.push({
      mesh: g,
      basket: target,
      t: 0,
      dur: 0.72,
      from: g.position.clone(),
      spin: (Math.random() - 0.5) * 3
    });
    return true;
  }

  /* 筐内槽位：底圈 4 · 中圈 3 · 顶 1 */
  function slotPos(i, innerR) {
    var r0 = Math.max(0.05, innerR * 0.52);
    if (i < 4) {
      var a = i / 4 * Math.PI * 2 + 0.45;
      return new THREE.Vector3(Math.cos(a) * r0, 0.115, Math.sin(a) * r0);
    }
    if (i < 7) {
      var a2 = (i - 4) / 3 * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a2) * r0 * 0.78, 0.285, Math.sin(a2) * r0 * 0.78);
    }
    return new THREE.Vector3(0, 0.45, 0);
  }

  function updateFlights(dt) {
    for (var i = flights.length - 1; i >= 0; i--) {
      var f = flights[i];
      f.t += dt;
      var k = Math.min(1, f.t / f.dur);
      var e = k * k * (3 - 2 * k);         // smoothstep
      var bp = f.basket.mesh.position.clone();
      var to = bp.clone();
      to.y += 0.16;
      // 抛物线：中点抬高
      var arc = Math.sin(Math.PI * e) * 0.55;
      f.mesh.position.lerpVectors(f.from, to, e);
      f.mesh.position.y += arc;
      f.mesh.rotation.y += f.spin * dt;
      if (k >= 1) {
        var idx = f.basket.load.length;
        f.mesh.position.copy(slotPos(idx, f.basket.mesh.userData.innerR));
        f.mesh.rotation.set((Math.random() - 0.5) * 0.5,
                            Math.random() * 6.28,
                            (Math.random() - 0.5) * 0.5);
        f.basket.mesh.add(f.mesh);
        f.basket.load.push(f.mesh);
        flights.splice(i, 1);
      }
    }
  }

  /* ---------------- 筐运动 ---------------- */
  function basketWorld(b) {
    return posAt(b.s, -0.004);
  }

  function updateBaskets(dt) {
    // 从高端往低端排序（s 大在前）
    baskets.sort(function (a, b) { return b.s - a.s; });

    var ACC = 9.81 * SLOPE * 0.40;
    var VMAX = 0.26;

    for (var i = 0; i < baskets.length; i++) {
      var b = baskets[i];
      var v = Math.min(VMAX, b.v + ACC * dt);
      if (b.__hold > 0) { b.__hold -= dt; v = 0; }

      var limit = CL;
      if (i > 0) limit = baskets[i - 1].s - SPACING;

      if (!b.released) {
        // 未放行：停在装载位排队
        var stopAt = LOAD_S + (b.__slot || 0) * SPACING;
        if (limit > stopAt) limit = stopAt;
      }

      var ns = b.s + v * dt;
      if (ns > limit) { ns = Math.max(b.s, limit); v = 0; }
      b.s = ns;
      b.v = v;

      var wp = basketWorld(b);
      b.mesh.position.copy(wp);
      b.mesh.rotation.z = TH;
      b.mesh.rotation.x = 0;
    }

    // 装满自动放行
    for (var k = 0; k < baskets.length; k++) {
      var bk = baskets[k];
      if (!bk.released && bk.load.length >= 6) {
        bk.released = true;
        bk.__hold = 1.6;          // 装满后原地停一下再走
        releaseTimer = 2.4;
      }
    }

    // 出料：s < 0.02 的筐移除并回收
    for (var j = baskets.length - 1; j >= 0; j--) {
      var bb = baskets[j];
      if (bb.s <= 0.03) {
        // 清理筐内榴莲
        bb.load.forEach(function (m) {
          if (m.parent) m.parent.remove(m);
          m.traverse && m.traverse(function (o) {
            if (o.isMesh && o.material && !o.material.__shared) o.material.dispose();
          });
        });
        lineGroup.remove(bb.mesh);
        bb.mesh.traverse(function (o) {
          if (o.isMesh && o.material) o.material.dispose();
        });
        baskets.splice(j, 1);
      }
    }
  }

  /* ---------------- 装载位挡板 ---------------- */
  function updateGate(dt) {
    releaseTimer -= dt;
    var anyReleased = false;
    for (var i = 0; i < baskets.length; i++) {
      if (baskets[i].released) { anyReleased = true; break; }
    }
    if (gatePlate) {
      var target = anyReleased ? -0.06 : 0;
      gatePlate.position.y += (0.026 + target - gatePlate.position.y) * Math.min(1, dt * 8);
    }
  }

  /* ---------------- 滚筒转动 ---------------- */
  function updateRollers(dt) {
    if (!rollerMesh) return;
    rollerPhi += dt * 2.6;
    var m = new THREE.Matrix4();
    var q = new THREE.Quaternion();
    var e = new THREE.Euler();
    for (var i = 0; i < rollerCount; i++) {
      var x = X_LOW + (i + 0.5) * PITCH;
      var p = posAt((i + 0.5) * PITCH, -R);
      p.z = Z_C;
      e.set(0, 0, TH);
      q.setFromEuler(e);
      // 滚筒自转（绕自身轴）
      var spin = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1), rollerPhi + i * 0.4);
      q.multiply(spin);
      m.compose(p, q, new THREE.Vector3(1, 1, 1));
      rollerMesh.setMatrixAt(i, m);
      stripeMesh.setMatrixAt(i, m);
    }
    rollerMesh.instanceMatrix.needsUpdate = true;
    stripeMesh.instanceMatrix.needsUpdate = true;
  }

  /* 未放行的筐按顺序排队，slot=0 在装载位 */
  function relayoutSlots() {
    var q = baskets.filter(function (b) { return !b.released; })
                    .sort(function (a, b) { return b.s - a.s; });
    // 让 slot 从 0 开始（越靠装载位 slot 越小）
    q.sort(function (a, b) { return a.s - b.s; });
    for (var i = 0; i < q.length; i++) q[i].__slot = i;
  }

  /* 保持队列长度 */
  function ensureQueue() {
    var waiting = baskets.filter(function (b) { return !b.released; });
    if (waiting.length < 4) {
      var top = CL - 0.15;
      var b = spawnBasket(top);
      b.__slot = waiting.length;
      relayoutSlots();
    }
  }

  /* ---------------- 主循环 ---------------- */
  var last = performance.now();
  function tick() {
    var now = performance.now();
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (state && state.ready) {
      updateRollers(dt);
      updateGate(dt);
      updateBaskets(dt);
      relayoutSlots();
      ensureQueue();
      updateFlights(dt);
    }
    requestAnimationFrame(tick);
  }

  /* ---------------- 启动 ---------------- */
  function build() {
    /* 货架里有个 resize 处理会按 camRadiusFor 重置相机距离，
       这里覆盖它，为滚筒线预留空间，避免窗口变化后视角又被拉近。 */
    try {
      if (typeof window.camRadiusFor === 'function' && !window.camRadiusFor.__cv) {
        var orig = window.camRadiusFor;
        var patched = function (base) {
          return +(orig(base) * 1.95).toFixed(2);
        };
        patched.__cv = true;
        window.camRadiusFor = patched;
      }
    } catch (e) {}

    buildLine();
    scene.add(lineGroup);

    // 初始筐：装载位一只 + 后方排队
    var n = 5;
    for (var i = 0; i < n; i++) {
      var b0 = spawnBasket(LOAD_S + i * SPACING);
      b0.__slot = 0;
    }
    // 重新计算排队槽位
    relayoutSlots();

    // 相机：把货架和滚筒线一起框进画面（直接生效，不等插值）
    try {
      var base = (typeof camRadiusFor === 'function') ? camRadiusFor(3.0) : 6.3;
      var R2 = base;
      var TH2 = 0.60, PH2 = 0.80;
      if (typeof cam !== 'undefined' && cam) {
        cam.target.set(0, 0.86, 0.42);
        cam.radius = R2; cam.phi = PH2; cam.theta = TH2;
      }
      if (typeof camGoal !== 'undefined' && camGoal) {
        camGoal.radius = R2; camGoal.phi = PH2; camGoal.theta = TH2;
      }
      if (typeof applyCamera === 'function') applyCamera();
      /* 调试探针：仅在 ?debug=1 时改写标题 */
      try {
        if (/[?&]debug=1/.test(location.search)) {
          var cp = (typeof camera !== 'undefined' && camera) ? camera.position : null;
          document.title = 'R' + (cam.radius || 0).toFixed(1) +
            (cp ? ' cam' + cp.y.toFixed(1) + '/' + cp.z.toFixed(1) : '');
        }
      } catch (e) {}
    } catch (e) {
      document.title = 'CAMERR ' + (e && e.message ? e.message : e);
    }

    window.__handoffDurian = handoff;
    window.__cvStats = function () {
      var s = window.__conveyor.stats();
      return s.baskets + 'x/' + s.loaded + 'f' + s.flying;
    };
    window.__cvCam = function () {
      try {
        return { r: cam.radius, phi: cam.phi, theta: cam.theta,
                 target: cam.target.toArray() };
      } catch (e) { return null; }
    };
    window.__conveyor = {
      baskets: baskets,
      flights: flights,
      stats: function () {
        return {
          baskets: baskets.length,
          loaded: baskets.reduce(function (s, b) { return s + b.load.length; }, 0),
          flying: flights.length
        };
      }
    };

    requestAnimationFrame(tick);

    /* 自动演示：?auto=1 时自动生成 → 上架 → 计算 → 取一组，
       便于快速核对联动效果（不影响正常使用） */
    try {
      if (/[?&]auto=1/.test(location.search)) {
        setTimeout(function () {
          try {
            if (typeof autoGenerateData === 'function') autoGenerateData();
            var lb = document.getElementById('btnLoadData');
            if (lb) lb.click();
            setTimeout(function () {
              try { if (typeof startRoundLoad === 'function') startRoundLoad(); } catch (e) {}
              setTimeout(function () {
                try {
                  if (typeof runOnlineSolve === 'function') {
                    Promise.resolve(runOnlineSolve()).then(function () {
                      setTimeout(function () {
                        try { if (typeof pickPlanGroup === 'function') pickPlanGroup('A'); } catch (e) {}
                      }, 1200);
                    }).catch(function () {});
                  }
                } catch (e) {}
              }, 7000);
            }, 900);
          } catch (e) {}
        }, 900);
      }
    } catch (e) {}
  }
})();
