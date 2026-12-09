/* =========================================================
   上架演示（单独文件）
   B 面地面堆放大量榴莲，工人逐颗搬到货架上摆好。
   与取果-滚筒线场景独立，验证好之后再合并。
   ========================================================= */
(function () {
  'use strict';

  var started = false;
  function boot() {
    if (started) return;
    if (typeof THREE === 'undefined' || typeof scene === 'undefined' || !scene) return;
    if (typeof state === 'undefined' || !state || !state.ready) return;
    started = true;
    build();
  }
  var wait = setInterval(boot, 120);
  setTimeout(function () { clearInterval(wait); }, 25000);

  /* ---------------- 规格 ---------------- */
  var PILE_Z = -1.25;          // 果堆中心（B 面，z 负方向）
  var PILE_X = 0.0;
  var PILE_W = 3.0;            // 堆的横向范围
  var PILE_D = 1.0;            // 堆的纵深
  var PILE_N = 40;             // 地面堆多少颗
  var WALK = 1.2;              // 步行速度 m/s

  var HOME = new THREE.Vector3(-0.15, 0, -0.52);

  /* ---------------- 状态 ---------------- */
  var worker = null;
  var pile = [];               // { mesh, taken, pos }
  var carried = null;
  var curTarget = null;        // { layer, col, group }
  var S = { state: 'idle', t: 0, dur: 0,
    from: new THREE.Vector3(), to: new THREE.Vector3(),
    alignFrom: new THREE.Vector3(), slideFrom: new THREE.Vector3(), outerZ: -0.24 };
  var LOG = [];
  var placedCount = 0;
  var errMsg = null;
  function log(m) { LOG.push(m); if (LOG.length > 6) LOG.shift(); }

  /* ---------------- 工人 ---------------- */
  function makeWorker(vestColor, hatColor) {
    var root = new THREE.Group();
    var skin = new THREE.MeshStandardMaterial({ color: 0xd9a071, roughness: 0.85 });
    var vest = new THREE.MeshStandardMaterial({ color: vestColor, roughness: 0.72 });
    var pants = new THREE.MeshStandardMaterial({ color: 0x28323f, roughness: 0.88 });
    var hat = new THREE.MeshStandardMaterial({ color: hatColor, roughness: 0.55 });
    var HIP_Y = 0.78;

    function leg(side) {
      var hip = new THREE.Group();
      hip.position.set(side * 0.10, HIP_Y, 0);
      var thigh = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.42, 0.155), pants);
      thigh.position.set(0, -0.21, 0); thigh.castShadow = true; hip.add(thigh);
      var knee = new THREE.Group(); knee.position.set(0, -0.42, 0);
      var shin = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.36, 0.145), pants);
      shin.position.set(0, -0.18, 0); shin.castShadow = true; knee.add(shin);
      var shoe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.07, 0.24),
        new THREE.MeshStandardMaterial({ color: 0x14181e, roughness: 0.9 }));
      shoe.position.set(0, -0.36, 0.035); shoe.castShadow = true; knee.add(shoe);
      hip.add(knee); hip.userData.knee = knee;
      root.add(hip);
      return hip;
    }
    var legL = leg(-1), legR = leg(1);

    var waist = new THREE.Group(); waist.position.set(0, HIP_Y, 0); root.add(waist);
    var torso = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.56, 0.24), vest);
    torso.position.set(0, 0.30, 0); torso.castShadow = true; waist.add(torso);

    var head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), skin);
    head.position.set(0, 0.68, 0); head.castShadow = true; waist.add(head);
    var cap = new THREE.Mesh(new THREE.SphereGeometry(0.118, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hat);
    cap.position.set(0, 0.70, 0); waist.add(cap);
    var brim = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.014, 18), hat);
    brim.position.set(0, 0.702, 0.015); waist.add(brim);

    function arm(side) {
      var shoulder = new THREE.Group();
      shoulder.position.set(side * 0.245, 0.50, 0);
      var upper = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.30, 0.105), vest);
      upper.position.set(0, -0.15, 0); upper.castShadow = true; shoulder.add(upper);
      var elbow = new THREE.Group(); elbow.position.set(0, -0.30, 0);
      var fore = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.28, 0.095), skin);
      fore.position.set(0, -0.14, 0); fore.castShadow = true; elbow.add(fore);
      var hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), skin);
      hand.position.set(0, -0.30, 0); elbow.add(hand);
      shoulder.add(elbow);
      shoulder.userData.elbow = elbow;
      shoulder.userData.hand = hand;
      waist.add(shoulder);
      return shoulder;
    }
    var armL = arm(-1), armR = arm(1);

    root.userData = {
      legL: legL, legR: legR, waist: waist, armL: armL, armR: armR,
      walkAmt: 0, walkPhase: 0,
      reach: 0, bend: 0, elbow: 0,
      reachT: 0, bendT: 0, elbowT: 0,
      faceTarget: 0, prevPos: new THREE.Vector3()
    };
    return root;
  }

  function updateWorker(w, dt) {
    var u = w.userData;
    var v = u.prevPos.lengthSq() > 0 ? w.position.distanceTo(u.prevPos) / Math.max(dt, 1e-4) : 0;
    u.prevPos.copy(w.position);
    var want = (v > 0.12) ? Math.min(1, v / 1.1) : 0;
    u.walkAmt += (want - u.walkAmt) * Math.min(1, dt * 5);
    if (u.walkAmt > 0.04) u.walkPhase += dt * (5.0 + 2.6 * u.walkAmt);

    var k = Math.min(1, dt * 7);
    u.reach += (u.reachT - u.reach) * k;
    u.bend += (u.bendT - u.bend) * k;
    u.elbow += (u.elbowT - u.elbow) * k;

    var d = u.faceTarget - w.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    w.rotation.y += d * Math.min(1, dt * 6);

    var sw = Math.sin(u.walkPhase), amp = u.walkAmt;
    u.legL.rotation.x = sw * 0.55 * amp;
    u.legR.rotation.x = -sw * 0.55 * amp;
    u.legL.userData.knee.rotation.x = Math.max(0, -sw) * 0.55 * amp;
    u.legR.userData.knee.rotation.x = Math.max(0, sw) * 0.55 * amp;

    u.waist.rotation.x = u.bend * 0.85 + 0.05 * amp;
    var baseX = -u.reach * 1.75;
    u.armL.rotation.x = baseX - sw * 0.42 * amp;
    u.armR.rotation.x = baseX + sw * 0.42 * amp;
    u.armL.rotation.z = 0.10 + u.reach * 0.20;
    u.armR.rotation.z = -0.10 - u.reach * 0.20;
    u.armL.userData.elbow.rotation.x = -u.elbow * 1.15;
    u.armR.userData.elbow.rotation.x = -u.elbow * 1.15;
  }

  function handPos(w) {
    w.updateMatrixWorld(true);
    var p = new THREE.Vector3();
    w.userData.armR.userData.hand.getWorldPosition(p);
    p.y += 0.06;
    return p;
  }

  /* ---------------- 地面果堆 ---------------- */
  function buildPile() {
    pile.forEach(function (p) { if (p.mesh) detachTree(p.mesh); });
    pile = [];
    var rnd = mulberry32(20261210);
    var COLS = 8, ROWS = 5;
    for (var i = 0; i < COLS * ROWS; i++) {
      var col = i % COLS, row = Math.floor(i / COLS);
      var x = PILE_X - PILE_W / 2 + (col + 0.5) * (PILE_W / COLS) + (rnd() - 0.5) * 0.11;
      var z = PILE_Z - PILE_D / 2 + (row + 0.5) * (PILE_D / ROWS) + (rnd() - 0.5) * 0.11;
      // 第二层叠上去，堆出高低起伏
      var layer2 = (i % 3 === 1) && rnd() > 0.35;
      var kg = 2.1 + rnd() * 1.0;
      var g = createDurianGroup({ id: 'P' + i, kg: kg, num: i * 13 + 5 }, x, z, 0);
      var rr = DURIAN_RADIUS * g.scale.x;
      var y = layer2 ? rr * 2.55 : rr * 0.92;
      g.position.set(x, y, z);
      g.rotation.y = rnd() * Math.PI * 2;
      g.rotation.z = (rnd() - 0.5) * 0.25;
      pile.push({ mesh: g, taken: false, pos: new THREE.Vector3(x, y, z) });
    }
    log('地面堆放 ' + pile.length + ' 颗');
  }

  function detachTree(m) {
    if (!m) return;
    if (m.parent) m.parent.remove(m);
    if (m.traverse) m.traverse(function (o) {
      if (o.isMesh && o.material && !o.material.__shared) o.material.dispose();
    });
  }

  function refillPile() {
    var any = false;
    for (var i = 0; i < pile.length; i++) {
      if (pile[i].taken) { pile[i].taken = false; if (pile[i].mesh) pile[i].mesh.visible = true; any = true; }
    }
    if (any) log('果堆已补充');
  }

  function takePileItem(nearX) {
    var best = null, bestD = 1e9;
    for (var i = 0; i < pile.length; i++) {
      var p = pile[i];
      if (p.taken) continue;
      var d = Math.abs(p.pos.x - nearX);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------------- 取一个待上架的果 ---------------- */
  function nextBatchId() {
    try {
      if (typeof BATCH === 'undefined' || !BATCH.order || !BATCH.order.length) return null;
      for (var k = 0; k < BATCH.order.length; k++) {
        var d = BATCH.rows[BATCH.order[k]];
        if (!d) continue;
        if (state.placements.has(d.id) || state.used.has(d.id)) continue;
        return d.id;
      }
    } catch (e) {}
    return null;
  }

  /* ---------------- 主状态机 ---------------- */
  function startPlace() {
    if (state.plan) return false;
    var cell = (typeof nextLoadCell === 'function') ? nextLoadCell() : null;
    if (!cell) { log('货架已摆满 60 格'); return false; }
    var id = nextBatchId();
    if (!id) { log('批次已用完'); return false; }

    var pileItem = takePileItem(HOME.x);
    if (!pileItem) {
      refillPile();
      pileItem = takePileItem(HOME.x);
      if (!pileItem) { log('地面没有果了'); return false; }
    }

    // 先在数据层登记（静默），把网格藏起来，由工人搬运后再显示
    var tgt = { layer: cell.layer, col: cell.col };
    if (!placeDurian(id, tgt, { silent: true })) return false;
    var pl = state.placements.get(id);
    if (!pl || !pl.group) return false;

    var group = pl.group;
    var finalPos = group.position.clone();
    group.visible = false;

    curTarget = { layer: cell.layer, col: cell.col, group: group, final: finalPos, pile: pileItem };

    // 走到果堆
    S.state = 'toPile'; S.t = 0;
    S.from.copy(worker.position);
    S.to.set(pileItem.pos.x, 0, pileItem.pos.z + 0.42);
    S.dur = Math.max(0.28, S.from.distanceTo(S.to) / WALK);
    worker.userData.faceTarget = Math.PI;   // 面向 -z（果堆）
    worker.userData.reachT = 0;
    worker.userData.bendT = 0.1;
    worker.userData.elbowT = 0.15;
    return true;
  }

  function update(dt) {
    if (!worker) return;

    if (S.state === 'idle') {
      // 回待命点
      if (worker.position.distanceTo(HOME) > 0.03) {
        var dir = HOME.clone().sub(worker.position);
        var step = Math.min(1, (WALK * dt) / Math.max(0.001, dir.length()));
        worker.position.addScaledVector(dir, step);
        worker.userData.faceTarget = 0;
      }
      worker.userData.reachT = 0; worker.userData.bendT = 0; worker.userData.elbowT = 0.1;
      startPlace();
      return;
    }

    S.t += dt;

    if (S.state === 'toPile') {
      var k = Math.min(1, S.t / S.dur);
      worker.position.lerpVectors(S.from, S.to, k * k * (3 - 2 * k));
      if (k >= 1) {
        S.state = 'bend'; S.t = 0;
        worker.userData.bendT = 0.85;
        worker.userData.reachT = 0.45;
        worker.userData.elbowT = 0.5;
      }
      return;
    }

    if (S.state === 'bend') {
      if (S.t > 0.45) {
        // 拿起：藏起地面那颗，把真实果显示在手上
        if (curTarget.pile && curTarget.pile.mesh) curTarget.pile.mesh.visible = false;
        if (curTarget.pile) curTarget.pile.taken = true;
        carried = curTarget.group;
        carried.visible = true;
        carried.position.copy(handPos(worker));
        S.state = 'toCell'; S.t = 0;
        S.from.copy(worker.position);
        var cxp = cellX(curTarget.col);
        S.to.set(cxp, 0, -0.46);        // 站在货架 B 面前
        S.dur = Math.max(0.30, S.from.distanceTo(S.to) / WALK);
        worker.userData.faceTarget = 0;  // 面向 +z（货架）
        worker.userData.bendT = 0.05;
        worker.userData.reachT = 0.30;
        worker.userData.elbowT = 1.0;
        log('搬第 ' + (placedCount + 1) + ' 颗 → L' + (curTarget.layer + 1) + '-' + (curTarget.col + 1));
      }
      return;
    }

    if (S.state === 'toCell') {
      var k2 = Math.min(1, S.t / S.dur);
      worker.position.lerpVectors(S.from, S.to, k2 * k2 * (3 - 2 * k2));
      if (carried) carried.position.copy(handPos(worker));
      if (k2 >= 1) {
        S.state = 'lift'; S.t = 0;
        // 层越高，手举得越高
        var lv = Math.max(0, Math.min(1, curTarget.layer / Math.max(1, RACK.levels.length - 1)));
        worker.userData.reachT = 0.55 + lv * 0.55;
        worker.userData.elbowT = 0.45 - lv * 0.25;
        worker.userData.bendT = 0.0;
      }
      return;
    }

    if (S.state === 'lift') {
      if (carried) carried.position.copy(handPos(worker));
      if (S.t > 0.35) {
        S.state = 'alignY'; S.t = 0;
        S.alignFrom.copy(curTarget.group.position);
        S.slideFrom.copy(curTarget.group.position);
        carried = null;
      }
      return;
    }

    /* 第一阶段：在货架外侧（z 负）把手抬/降到格位高度，
       不在货架内部做上下移动，避免穿过层板 */
    if (S.state === 'alignY') {
      var gy = curTarget.group;
      var k4 = Math.min(1, S.t / 0.40);
      var e4 = k4 * k4 * (3 - 2 * k4);
      gy.position.x = S.alignFrom.x + (curTarget.final.x - S.alignFrom.x) * e4;
      gy.position.z = S.alignFrom.z + (S.outerZ - S.alignFrom.z) * e4;
      gy.position.y = S.alignFrom.y + (curTarget.final.y - S.alignFrom.y) * e4;
      if (k4 >= 1) {
        S.state = 'slideIn'; S.t = 0;
        S.slideFrom.copy(gy.position);
      }
      return;
    }

    /* 第二阶段：在格位高度水平送进格子（不碰层板） */
    if (S.state === 'slideIn') {
      var g2 = curTarget.group;
      var k5 = Math.min(1, S.t / 0.32);
      var e5 = k5 * k5 * (3 - 2 * k5);
      g2.position.x = S.slideFrom.x + (curTarget.final.x - S.slideFrom.x) * e5;
      g2.position.z = S.slideFrom.z + (curTarget.final.z - S.slideFrom.z) * e5;
      g2.position.y = curTarget.final.y;
      if (k5 >= 1) {
        g2.position.copy(curTarget.final);
        g2.rotation.set(0, Math.random() * 6.28, 0);
        placedCount++;
        curTarget = null;
        S.state = 'idle'; S.t = 0;
        worker.userData.reachT = 0;
        worker.userData.bendT = 0;
        worker.userData.elbowT = 0.1;
        worker.userData.faceTarget = 0;
        try { if (typeof refreshAll === 'function') refreshAll(); } catch (e) {}
      }
      return;
    }

    if (S.state === 'settle') {
      var g = curTarget.group;
      var k3 = Math.min(1, S.t / 0.35);
      var e3 = k3 * k3;
      g.position.lerpVectors(g.position.clone(), curTarget.final, e3);
      if (k3 >= 1) {
        g.position.copy(curTarget.final);
        g.rotation.set(0, Math.random() * 6.28, 0);
        placedCount++;
        curTarget = null;
        S.state = 'idle'; S.t = 0;
        worker.userData.reachT = 0;
        worker.userData.bendT = 0;
        worker.userData.elbowT = 0.1;
        worker.userData.faceTarget = 0;
        try { if (typeof refreshAll === 'function') refreshAll(); } catch (e) {}
      }
      return;
    }
  }

  function cellX(col) {
    var left = -RACK.L / 2 + col * RACK.cellW;
    return left + RACK.cellW / 2;
  }

  /* ---------------- 主循环 ---------------- */
  var last = performance.now();
  function tick() {
    var now = performance.now();
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    try {
      if (state && state.ready) {
        update(dt);
        updateWorker(worker, dt);
      }
    } catch (e) {
      errMsg = (e && e.message) || String(e);
      if (!errMsg.__l) { errMsg.__l = true; log('ERR ' + errMsg); }
    }
    requestAnimationFrame(tick);
  }

  /* ---------------- 启动 ---------------- */
  function build() {
    buildPile();

    worker = makeWorker(0xff8a1f, 0xf2c53d);
    worker.position.copy(HOME);
    worker.rotation.y = 0;
    worker.userData.faceTarget = 0;
    scene.add(worker);

    // 相机从 B 面看：果堆在前，货架在后
    try {
      var R2 = (typeof camRadiusFor === 'function') ? camRadiusFor(3.0) * 2.35 : 7.6;
      var TH2 = Math.PI - 0.66, PH2 = 0.82;
      if (typeof cam !== 'undefined' && cam) {
        cam.target.set(0.05, 1.00, -0.55);
        cam.radius = R2; cam.phi = PH2; cam.theta = TH2;
      }
      if (typeof camGoal !== 'undefined' && camGoal) {
        camGoal.radius = R2; camGoal.phi = PH2; camGoal.theta = TH2;
      }
      if (typeof applyCamera === 'function') applyCamera();
    } catch (e) {}

    // 准备数据：生成一批果并载入（不自动上架，交给工人）
    setTimeout(function () {
      try {
        if (typeof autoGenerateData === 'function') autoGenerateData();
        var lb = document.getElementById('btnLoadData');
        if (lb) lb.click();
        log('批次已就绪，开始上架');
      } catch (e) { log('批次准备失败'); }
    }, 600);

    /* 调试面板 */
    try {
      if (/[?&]debug=1/.test(location.search)) {
        var box = document.createElement('div');
        box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;' +
          'background:rgba(0,0,0,.76);color:#c6ff5c;font:11px/1.45 ui-monospace,monospace;' +
          'padding:6px 9px;border-radius:7px;white-space:pre;pointer-events:none';
        document.body.appendChild(box);
        setInterval(function () {
          var onRack = state.placements ? state.placements.size : 0;
          box.textContent = 'state:' + S.state + '  架上:' + onRack + '  已放:' + placedCount +
            (errMsg ? ('\nERR ' + errMsg) : '') + '\n' + LOG.slice(-3).join('\n');
        }, 350);
      }
    } catch (e) {}

    window.__loadStats = function () {
      return { state: S.state, onRack: state.placements.size, placed: placedCount, err: errMsg };
    };

    requestAnimationFrame(tick);
  }
})();
