/* =========================================================
   货架 × 滚筒线 联动模块（工人版）
   - 工人 A：站在货架与滚筒线之间，逐颗把榴莲放进塑料筐
   - 滚筒线上同时只有一只筐
   - 装满后挡板放行，筐滑到出料端
   - 工人 B：把筐里的榴莲逐颗搬到旁边的托盘上，码成矩阵
   - 旧筐离开后，线上摆上新筐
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
  var SLOPE = 0.075;
  var Y_LOW = 0.20;
  var R = 0.046;              // 滚筒半径
  var PITCH = 0.092;
  var Z_C = 1.24;             // 输送线中心 z
  var BASKET_D = 0.46;
  var LOAD_S = 1.95;          // 装载位（距低端）
  var END_S = 0.24;           // 出料端停位
  var FILL_MAX = 6;           // 每筐装几颗

  var COS = 1 / Math.sqrt(1 + SLOPE * SLOPE);
  var SIN = SLOPE / Math.sqrt(1 + SLOPE * SLOPE);
  var TH = Math.atan(SLOPE);

  function topY(x) { return Y_LOW + (x - X_LOW) * SLOPE; }
  function posAt(s, up) {
    var x = X_LOW + s, y = topY(x), u = up || 0;
    return new THREE.Vector3(x + u * SIN, y + u * COS, Z_C);
  }

  /* 工人站位 */
  var W1_POS = new THREE.Vector3(X_LOW + LOAD_S - 0.55, 0, Z_C - 0.52);
  var W2_POS = new THREE.Vector3(-2.40, 0, Z_C + 0.06);

  /* 托盘 / 码垛矩阵 */
  var PX0 = -2.88, PZ0 = 0.05;   // 第一颗位置（托盘左后侧）
  var GAP = 0.26, COLS = 5;

  /* ---------------- 材质 ---------------- */
  var M = {
    frame:  new THREE.MeshStandardMaterial({ color: 0x2b3746, roughness: 0.55, metalness: 0.72 }),
    leg:    new THREE.MeshStandardMaterial({ color: 0x232c38, roughness: 0.62, metalness: 0.66 }),
    roller: new THREE.MeshStandardMaterial({ color: 0xb9c4cf, roughness: 0.30, metalness: 0.90 }),
    stripe: new THREE.MeshStandardMaterial({ color: 0x6d7c8b, roughness: 0.5, metalness: 0.6 }),
    gate:   new THREE.MeshStandardMaterial({ color: 0xd7e04a, roughness: 0.5, metalness: 0.35 }),
    pad:    new THREE.MeshStandardMaterial({ color: 0x14181e, roughness: 0.9, metalness: 0.05 }),
    pallet: new THREE.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.9, metalness: 0.1 })
  };
  var BASKET_COLORS = [0x3f8ecb, 0x4aa3d8, 0x2f7cb8, 0x53aede];

  var lineGroup = new THREE.Group();
  lineGroup.name = 'conveyor';
  var rollerMesh = null, stripeMesh = null, rollerCount = 0, rollerPhi = 0;
  var gateGroup = null, gatePlate = null;

  /* 单筐状态机 */
  var basket = null;
  var basketPhase = 'none';   // 'incoming' | 'fill' | 'slide' | 'unload' | 'removing'
  var phaseT = 0, unloadTimer = 0, unloadIdx = 0;
  var basketSeq = 0;

  /* 榴莲飞行 / 搬运 */
  var flights = [];           // 货架 → 手 → 筐
  var pending = [];           // 等筐的榴莲
  var carries = [];           // 工人B 搬运中

  /* 工人 */
  var workerA = null, workerB = null;
  var LOG = [];
  function log(m) { LOG.push(m); if (LOG.length > 8) LOG.shift(); }

  /* ---------------- 基础几何 ---------------- */
  function addBox(g, w, h, d, mat, p) {
    var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.copy(p);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    return m;
  }

  function buildLine() {
    var Ls = CL / COS, railH = 0.062, railT = 0.03;
    var dC = R + 0.014, zRail = CW / 2 + railT / 2;

    [-1, 1].forEach(function (sgn) {
      var p = posAt(CL / 2, -dC); p.z = Z_C + sgn * zRail;
      addBox(lineGroup, Ls + 0.04, railH, railT, M.frame, p).rotation.z = TH;
    });

    var dB = dC + railH / 2;
    [0.06, 0.28, 0.5, 0.72, 0.94].forEach(function (f) {
      var x0 = X_LOW + f * CL;
      var top = topY(x0 - dB * SIN) - dB * COS;
      [-1, 1].forEach(function (sgn) {
        addBox(lineGroup, 0.042, top, 0.042, M.leg, new THREE.Vector3(x0, top / 2, Z_C + sgn * zRail));
        addBox(lineGroup, 0.11, 0.012, 0.11, M.pad, new THREE.Vector3(x0, 0.006, Z_C + sgn * zRail));
      });
      addBox(lineGroup, 0.032, 0.032, zRail * 2, M.leg, new THREE.Vector3(x0, Math.max(0.035, top * 0.45), Z_C));
    });

    rollerCount = Math.floor(CL / PITCH);
    var rg = new THREE.CylinderGeometry(R, R, CW, 18, 1);
    rg.rotateX(Math.PI / 2);
    rollerMesh = new THREE.InstancedMesh(rg, M.roller, rollerCount);
    rollerMesh.receiveShadow = true; rollerMesh.frustumCulled = false;

    var sg = new THREE.BoxGeometry(R * 0.55, R * 0.14, CW * 0.985);
    sg.translate(0, R * 0.97, 0);
    stripeMesh = new THREE.InstancedMesh(sg, M.stripe, rollerCount);
    stripeMesh.frustumCulled = false;
    lineGroup.add(rollerMesh, stripeMesh);

    // 出料端挡板
    var end = new THREE.Group();
    end.position.copy(posAt(0.02, 0)); end.rotation.z = TH;
    addBox(end, 0.012, 0.07, CW + 0.04, M.gate, new THREE.Vector3(0, 0.035, 0));
    lineGroup.add(end);

    // 装载位挡板
    gateGroup = new THREE.Group();
    gateGroup.position.copy(posAt(LOAD_S, 0));
    gateGroup.rotation.z = TH;
    gatePlate = addBox(gateGroup, 0.03, 0.062, CW - 0.02, M.gate, new THREE.Vector3(0, 0.026, 0));
    lineGroup.add(gateGroup);

    // 托盘
    var pal = new THREE.Mesh(new THREE.BoxGeometry(COLS * GAP + 0.24, 0.05, 4 * GAP + 0.24), M.pallet);
    pal.position.set(PX0 + (COLS - 1) * GAP / 2, 0.025, PZ0 + 1.5 * GAP);
    pal.receiveShadow = true;
    lineGroup.add(pal);
  }

  /* ---------------- 塑料筐（敞口带竖筋的周转篮） ---------------- */
  var basketOuterGeo = null, basketInnerGeo = null, basketRibGeo = null;

  function buildBasketGeos() {
    if (basketOuterGeo) return;
    var D = BASKET_D;
    var h = 0.74 * D;            // 高度
    var rTop = D / 2;            // 上口半径
    var rBot = D * 0.40;         // 底部半径
    var lip = D * 0.042;         // 口沿外翻宽度
    var wall = D * 0.028;        // 壁厚
    var base = D * 0.05;         // 底厚

    // 外壁轮廓
    var outerPts = [
      [0, 0],
      [rBot, 0],
      [rBot + wall * 0.4, base * 0.55],
      [rTop, h],
      [rTop + lip, h],
      [rTop + lip, h + D * 0.045],
      [rTop - wall, h + D * 0.045],
      [rBot + wall, base],
      [0, base]
    ].map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    basketOuterGeo = new THREE.LatheGeometry(outerPts, 40);

    // 内壁（略小、颜色更深）
    // 注意：最后一点不能回到轴心，否则会把筐口封住
    var innerPts = [
      [0, base],
      [rBot + wall, base],
      [rTop - wall, h + D * 0.02]
    ].map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    basketInnerGeo = new THREE.LatheGeometry(innerPts, 36);

    // 竖向加强筋
    basketRibGeo = new THREE.BoxGeometry(D * 0.020, h * 0.78, D * 0.016);
  }

  function makeBasket() {
    var id = ++basketSeq;
    var baseColor = BASKET_COLORS[id % BASKET_COLORS.length];
    var g = new THREE.Group();

    buildBasketGeos();

    var matOuter = new THREE.MeshStandardMaterial({
      color: baseColor, roughness: 0.58, metalness: 0.04, side: THREE.DoubleSide
    });
    var matInner = new THREE.MeshStandardMaterial({
      color: new THREE.Color(baseColor).multiplyScalar(0.74),
      roughness: 0.85, metalness: 0.02, side: THREE.DoubleSide
    });

    var body = new THREE.Mesh(basketOuterGeo, matOuter);
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);

    var inner = new THREE.Mesh(basketInnerGeo, matInner);
    inner.receiveShadow = true;
    g.add(inner);

    // 竖筋：绕一圈
    var D = BASKET_D, h = 0.74 * D;
    var rMid = (D * 0.40 + D / 2) / 2;
    var ribN = 14;
    for (var i = 0; i < ribN; i++) {
      var a = (i / ribN) * Math.PI * 2;
      var rib = new THREE.Mesh(basketRibGeo, matOuter);
      rib.position.set(Math.cos(a) * rMid, h * 0.45 + D * 0.045, Math.sin(a) * rMid);
      rib.rotation.y = Math.PI / 2 - a;
      rib.castShadow = true;
      g.add(rib);
    }

    // 口沿加一圈箍
    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(D / 2 + D * 0.028, D * 0.016, 8, 32),
      matOuter
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = h + D * 0.045;
    g.add(ring);

    g.userData = { id: id, load: [] };
    lineGroup.add(g);
    return g;
  }

  function spawnBasket(s, phase) {
    basket = { s: s, v: 0, mesh: makeBasket(), load: [] };
    basketPhase = phase || 'incoming';
    phaseT = 0;
    return basket;
  }

  function detachTree(m) {
    if (!m) return;
    if (m.parent) m.parent.remove(m);
    if (m.traverse) m.traverse(function (o) {
      if (o.isMesh && o.material && !o.material.__shared) o.material.dispose();
    });
  }

  function disposeBasket() {
    if (!basket) return;
    basket.load.forEach(function (m) { detachTree(m); });
    detachTree(basket.mesh);
    basket = null;
    basketPhase = 'none';
  }

  /* ---------------- 工人 ---------------- */
  function makeWorker(vestColor, hatColor) {
    var g = new THREE.Group();
    var skin = new THREE.MeshStandardMaterial({ color: 0xd9a071, roughness: 0.85 });
    var vest = new THREE.MeshStandardMaterial({ color: vestColor, roughness: 0.72 });
    var pants = new THREE.MeshStandardMaterial({ color: 0x28323f, roughness: 0.88 });
    var hat = new THREE.MeshStandardMaterial({ color: hatColor, roughness: 0.55 });

    // 腿
    [-1, 1].forEach(function (s) {
      var leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.78, 0.16), pants);
      leg.position.set(s * 0.10, 0.39, 0);
      leg.castShadow = true;
      g.add(leg);
    });
    // 躯干
    var torso = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.56, 0.24), vest);
    torso.position.set(0, 1.06, 0);
    torso.castShadow = true;
    g.add(torso);
    // 领口
    var collar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.20), skin);
    collar.position.set(0, 1.35, 0);
    g.add(collar);
    // 头
    var head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), skin);
    head.position.set(0, 1.45, 0);
    head.castShadow = true;
    g.add(head);
    // 安全帽
    var cap = new THREE.Mesh(new THREE.SphereGeometry(0.118, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hat);
    cap.position.set(0, 1.47, 0);
    g.add(cap);
    var brim = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.014, 18), hat);
    brim.position.set(0, 1.472, 0.015);
    g.add(brim);

    // 手臂（肩部枢轴）
    function arm(side) {
      var pivot = new THREE.Group();
      pivot.position.set(side * 0.245, 1.28, 0);
      var upper = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.34, 0.105), vest);
      upper.position.set(0, -0.17, 0);
      upper.castShadow = true;
      pivot.add(upper);
      var fore = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.32, 0.095), skin);
      fore.position.set(0, -0.50, 0);
      fore.castShadow = true;
      pivot.add(fore);
      var hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), skin);
      hand.position.set(0, -0.68, 0);
      pivot.add(hand);
      pivot.userData.hand = hand;
      g.add(pivot);
      return pivot;
    }
    var armL = arm(-1), armR = arm(1);

    g.userData = { armL: armL, armR: armR, reach: 0, reachTarget: 0, baseY: 0, phase: Math.random() * 6.28 };
    return g;
  }

  function updateWorker(w, dt, t) {
    var k = Math.min(1, dt * 7);
    w.userData.reach += (w.userData.reachTarget - w.userData.reach) * k;
    /* 朝向插值 */
    if (w.userData.faceTarget != null) {
      var d = w.userData.faceTarget - w.rotation.y;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      w.rotation.y += d * Math.min(1, dt * 5);
    }
    var r = w.userData.reach;
    var swing = Math.sin(t / 900 + w.userData.phase) * 0.05;
    // 手臂前伸（绕 X 轴向前）
    var rx = -r * 1.15;
    w.userData.armL.rotation.x = rx + swing;
    w.userData.armR.rotation.x = rx - swing;
    // 抬手时略微张开
    w.userData.armL.rotation.z = 0.10 + r * 0.12;
    w.userData.armR.rotation.z = -0.10 - r * 0.12;
    // 轻微呼吸
    w.position.y = Math.max(0, Math.sin(t / 1100 + w.userData.phase) * 0.008);
  }

  function handWorld(w) {
    var p = new THREE.Vector3();
    w.userData.armR.userData.hand.getWorldPosition(p);
    return p;
  }

  /* ---------------- 筐运动 ---------------- */
  function basketS() { return basket ? basket.s : 0; }

  function placeBasketMesh() {
    if (!basket) return;
    var p = posAt(basket.s, -0.004);
    basket.mesh.position.copy(p);
    basket.mesh.rotation.z = TH;
  }

  function updateBasket(dt) {
    phaseT += dt;

    if (basketPhase === 'incoming' && basket) {
      // 新筐从高端滑到装载位
      basket.v = Math.min(0.62, basket.v + 1.2 * dt);
      basket.s -= basket.v * dt;
      if (basket.s <= LOAD_S) { basket.s = LOAD_S; basket.v = 0; basketPhase = 'fill'; phaseT = 0; }
    } else if (basketPhase === 'fill') {
      if (basket && basket.load.length >= FILL_MAX) {
        basketPhase = 'slide'; phaseT = 0; basket.v = 0;
      }
    } else if (basketPhase === 'slide') {
      basket.v = Math.min(0.62, basket.v + 1.4 * dt);
      basket.s -= basket.v * dt;
      if (basket.s <= END_S) { basket.s = END_S; basket.v = 0; basketPhase = 'unload'; phaseT = 0; unloadTimer = 0; unloadIdx = 0; }
    } else if (basketPhase === 'unload') {
      // 到站后停顿 0.6s，由工人B整体搬走
      unloadTimer += dt;
      if (unloadTimer >= 0.6) {
        basketPhase = 'none';
        carryBasketAway();
      }
    }

    // 挡板：装载位挡板在 fill 时立起，放行时下沉
    if (gatePlate) {
      var target = (basketPhase === 'fill' || basketPhase === 'incoming') ? 0 : -0.062;
      gatePlate.position.y += (0.026 + target - gatePlate.position.y) * Math.min(1, dt * 8);
    }

    placeBasketMesh();
  }

  /* ---------------- 榴莲：货架 → 手 → 筐 ---------------- */
  function handoff(id, placement) {
    if (!placement || !placement.group) return false;
    flights.push({
      mesh: placement.group,
      phase: 'toHand',
      t: 0,
      delay: flights.length * 0.24,     // 逐颗，错开出发
      from: placement.group.position.clone(),
      spin: (Math.random() - 0.5) * 3
    });
    log('handoff id=' + id);
    if (workerA) {
      workerA.userData.reachTarget = 1;
      workerA.userData.faceTarget = Math.PI;   // 面向货架取果
    }
    return true;
  }

  function flightTargetHand() {
    if (workerA) {
      var h = handWorld(workerA);
      return new THREE.Vector3(h.x, h.y + 0.06, h.z);
    }
    return new THREE.Vector3(W1_POS.x, 1.15, W1_POS.z);
  }

  function dropIntoBasket(mesh) {
    log('drop phase=' + basketPhase + ' bs=' + (basket ? basket.s.toFixed(2) : 'null') +
        ' n=' + (basket ? basket.load.length : -1));
    if (basket && basketPhase === 'fill') {
      var idx = basket.load.length;
      mesh.position.copy(basketSlot(idx));
      mesh.rotation.set((Math.random() - .5) * .5, Math.random() * 6.28, (Math.random() - .5) * .5);
      basket.mesh.add(mesh);
      basket.load.push(mesh);
      return true;
    }
    // 没筐就先停在装载位上方等待
    pending.push(mesh);
    return false;
  }

  function basketSlot(i) {
    var innerR = Math.max(0.06, 0.42 * BASKET_D - 0.02);
    var r0 = innerR * 0.52;
    if (i < 4) {
      var a = i / 4 * Math.PI * 2 + 0.45;
      return new THREE.Vector3(Math.cos(a) * r0, 0.105, Math.sin(a) * r0);
    }
    if (i < 6) {
      var a2 = (i - 4) / 2 * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a2) * r0 * 0.7, 0.265, Math.sin(a2) * r0 * 0.7);
    }
    return new THREE.Vector3(0, 0.41, 0);
  }

  function updateFlights(dt) {
    for (var i = flights.length - 1; i >= 0; i--) {
      var f = flights[i];
      if (f.delay > 0) { f.delay -= dt; continue; }
      f.t += dt;

      if (f.phase === 'toHand') {
        var k = Math.min(1, f.t / 0.55);
        var e = k * k * (3 - 2 * k);
        var to = flightTargetHand();
        f.mesh.position.lerpVectors(f.from, to, e);
        f.mesh.position.y += Math.sin(Math.PI * e) * 0.42;
        f.mesh.rotation.y += f.spin * dt;
        if (k >= 1) {
          f.phase = 'toBasket'; f.t = 0;
          f.from = f.mesh.position.clone();
          if (workerA) workerA.userData.faceTarget = 0;   // 转向滚筒线
        }
      } else {
        var k2 = Math.min(1, f.t / 0.34);
        var e2 = k2 * k2;
        var bp = basket ? posAt(basket.s, 0.22) : posAt(LOAD_S, 0.22);
        f.mesh.position.lerpVectors(f.from, bp, e2);
        if (k2 >= 1) {
          if (workerA) workerA.userData.reachTarget = 0;
          dropIntoBasket(f.mesh);
          flights.splice(i, 1);
        }
      }
    }

    // 筐就位后，把等待的榴莲依次放下
    if (basketPhase === 'fill' && pending.length && basket && basket.load.length < FILL_MAX) {
      var m = pending.shift();
      if (m) dropIntoBasket(m);
    }
  }

  /* ---------------- 工人B：把装满的筐搬到一边摆成矩阵 ---------------- */
  var placedBaskets = [];       // 已摆好的筐
  var BX0 = -2.92, BZ0 = 0.02;  // 摆筐矩阵起点
  var BGAP = 0.56, BCOLS = 3, BMAX = 6;

  function basketSlotPos(i) {
    var col = i % BCOLS, row = Math.floor(i / BCOLS);
    return new THREE.Vector3(BX0 + col * BGAP, 0.05, BZ0 + row * BGAP);
  }

  /* 拿走当前筐（连同里面的榴莲），摆到矩阵里 */
  function carryBasketAway() {
    log('carryAway load=' + (basket ? basket.load.length : 'null'));
    if (!basket) return;
    var idx = placedBaskets.length;
    var target = basketSlotPos(idx);

    carries.push({
      obj: basket.mesh,
      load: basket.load.slice(),
      t: 0,
      dur: 1.35,
      from: basket.mesh.position.clone(),
      to: target,
      fromRot: basket.mesh.rotation.z,
      kind: 'basket'
    });

    // 从线上移交出去
    placedBaskets.push({ mesh: basket.mesh, load: basket.load.slice(), settled: false });
    basket.load = [];
    basket = null;
    basketPhase = 'none';

    if (workerB) workerB.userData.reachTarget = 1;

    // 超出容量：撤走最早的
    if (placedBaskets.length > BMAX) {
      var old = placedBaskets.shift();
      reflowBaskets(old);
    } else {
      scheduleNewBasket();
    }
  }

  /* 摆位重新排列（撤走最早的一只后整体前移） */
  function reflowBaskets(removed) {
    if (removed && removed.mesh) detachTree(removed.mesh);
    for (var i = 0; i < placedBaskets.length; i++) {
      var pb = placedBaskets[i];
      var to = basketSlotPos(i);
      carries.push({
        obj: pb.mesh, load: pb.load, t: 0, dur: 0.7,
        from: pb.mesh.position.clone(), to: to,
        fromRot: pb.mesh.rotation.z, kind: 'basket'
      });
    }
    scheduleNewBasket();
  }

  function scheduleNewBasket() {
    setTimeout(function () {
      if (basketPhase === 'none' && !basket) {
        spawnBasket(CL - 0.12, 'incoming');
      }
    }, 600);
  }

  function updateCarries(dt) {
    for (var i = carries.length - 1; i >= 0; i--) {
      var c = carries[i];
      c.t += dt;
      var k = Math.min(1, c.t / c.dur);
      var e = k * k * (3 - 2 * k);
      c.obj.position.lerpVectors(c.from, c.to, e);
      // 抬起再放下
      c.obj.position.y += Math.sin(Math.PI * e) * 0.34;
      // 从倾斜转为水平
      c.obj.rotation.z = c.fromRot * (1 - e);
      if (k >= 1) {
        c.obj.position.copy(c.to);
        c.obj.rotation.z = 0;
        carries.splice(i, 1);
        if (workerB && carries.length === 0) workerB.userData.reachTarget = 0;
      }
    }
  }

  /* ---------------- 滚筒转动 ---------------- */
  function updateRollers(dt) {
    if (!rollerMesh) return;
    var spinning = basketPhase === 'incoming' || basketPhase === 'slide' || basketPhase === 'removing';
    rollerPhi += dt * (spinning ? 7.0 : 2.2);
    var m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    var axis = new THREE.Vector3(0, 0, 1);
    for (var i = 0; i < rollerCount; i++) {
      var p = posAt((i + 0.5) * PITCH, -R);
      p.z = Z_C;
      e.set(0, 0, TH);
      q.setFromEuler(e);
      q.multiply(new THREE.Quaternion().setFromAxisAngle(axis, rollerPhi + i * 0.35));
      m.compose(p, q, new THREE.Vector3(1, 1, 1));
      rollerMesh.setMatrixAt(i, m);
      stripeMesh.setMatrixAt(i, m);
    }
    rollerMesh.instanceMatrix.needsUpdate = true;
    stripeMesh.instanceMatrix.needsUpdate = true;
  }

  /* ---------------- 主循环 ---------------- */
  var last = performance.now();
  function tick() {
    var now = performance.now();
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (state && state.ready) {
      updateRollers(dt);
      if (basket || basketPhase !== 'none') updateBasket(dt);
      if (workerA) updateWorker(workerA, dt, now);
      if (workerB) updateWorker(workerB, dt, now);
      updateFlights(dt);
      updateCarries(dt);
    }
    requestAnimationFrame(tick);
  }

  /* ---------------- 启动 ---------------- */
  function build() {
    try {
      if (typeof window.camRadiusFor === 'function' && !window.camRadiusFor.__cv) {
        var orig = window.camRadiusFor;
        var patched = function (base) { return +(orig(base) * 2.02).toFixed(2); };
        patched.__cv = true;
        window.camRadiusFor = patched;
      }
    } catch (e) {}

    buildLine();
    scene.add(lineGroup);

    // 两个工人
    workerA = makeWorker(0xff8a1f, 0xf2c53d);   // 橙马甲
    workerA.position.copy(W1_POS);
    workerA.rotation.y = Math.PI;                // 面向货架（-z）
    workerA.userData.faceTarget = Math.PI;
    lineGroup.add(workerA);

    workerB = makeWorker(0x39a9e0, 0xf2c53d);   // 蓝马甲
    workerB.position.copy(W2_POS);
    workerB.rotation.y = Math.PI * 0.9;           // 面向摆筐区
    workerB.userData.faceTarget = Math.PI * 0.9;
    lineGroup.add(workerB);

    // 首只筐
    spawnBasket(CL - 0.12, 'incoming');
    placedBaskets = [];

    // 相机
    try {
      var R2 = (typeof camRadiusFor === 'function') ? camRadiusFor(3.0) : 6.4;
      var TH2 = 0.56, PH2 = 0.76;
      if (typeof cam !== 'undefined' && cam) {
        cam.target.set(-0.42, 0.95, 0.42);
        cam.radius = R2; cam.phi = PH2; cam.theta = TH2;
      }
      if (typeof camGoal !== 'undefined' && camGoal) {
        camGoal.radius = R2; camGoal.phi = PH2; camGoal.theta = TH2;
      }
      if (typeof applyCamera === 'function') applyCamera();
    } catch (e) {}

    window.__handoffDurian = handoff;
    window.__cvStats = function () {
      return {
        phase: basketPhase,
        inBasket: basket ? basket.load.length : 0,
        placed: placedBaskets.length,
        flying: flights.length,
        pending: pending.length
      };
    };
    window.__cvCam = function () {
      try { return { r: cam.radius, phi: cam.phi, target: cam.target.toArray() }; } catch (e) { return null; }
    };
    window.__cvInfo = 'R' + (typeof cam !== 'undefined' ? cam.radius.toFixed(1) : '?');
    try {
      if (/[?&]debug=1/.test(location.search)) {
        var box = document.createElement('div');
        box.id = 'cvDbg';
        box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;' +
          'background:rgba(0,0,0,.72);color:#c6ff5c;font:11px/1.5 ui-monospace,monospace;' +
          'padding:6px 9px;border-radius:7px;white-space:pre;pointer-events:none';
        document.body.appendChild(box);
        setInterval(function () {
          var s = window.__cvStats();
          var txt = 'phase ' + s.phase + '  筐' + s.inBasket + '  摆' + s.placed +
                    '  飞' + s.flying + '  等' + s.pending + '\n' +
                    LOG.slice(-4).join('\n');
          box.textContent = txt;
          document.title = s.phase + ' | ' + s.inBasket + '/' + s.placed;
        }, 400);
      }
    } catch (e) {}

    requestAnimationFrame(tick);

    /* 自动演示：?auto=1 */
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
              }, 8000);
            }, 900);
          } catch (e) {}
        }, 900);
      }
    } catch (e) {}
  }
})();
