/* =========================================================
   货架 × 滚筒线 联动模块（工人逐颗取果版）
   - 工人 A：走到货架前 → 取一颗 → 走到筐边 → 放进筐 → 再取下一颗
   - 滚筒线上同时只有一只筐
   - 装满了整筐滑下去，工人 B 把整筐搬到旁边整齐摆好
   - 旧筐离开后，线上补一只新筐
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
  var CL = 4.60;              // 输送线长度（加长）
  var CW = 0.62;
  var X_LOW = -2.75;          // 低端（出料侧）x
  var SLOPE = 0.058;
  var Y_LOW = 0.22;
  var R = 0.046;
  var PITCH = 0.092;
  var Z_C = 1.24;
  var BASKET_D = 0.46;
  var LOAD_S = 3.05;          // 装载位（距低端）
  var END_S = 0.55;           // 出料端停位
  var FILL_MAX = 6;

  var COS = 1 / Math.sqrt(1 + SLOPE * SLOPE);
  var SIN = SLOPE / Math.sqrt(1 + SLOPE * SLOPE);
  var TH = Math.atan(SLOPE);

  function topY(x) { return Y_LOW + (x - X_LOW) * SLOPE; }
  function posAt(s, up) {
    var x = X_LOW + s, y = topY(x), u = up || 0;
    return new THREE.Vector3(x + u * SIN, y + u * COS, Z_C);
  }
  function sToX(s) { return X_LOW + s; }

  /* 工人站位 */
  var W1_HOME = new THREE.Vector3(-0.10, 0, 0.52);   // 通道里待命
  var W2_POS  = new THREE.Vector3(-2.46, 0, 1.06);   // 出料端旁（离托盘留出弯腰余量）

  /* 摆筐矩阵（输送线后方左侧） */
  var BX0 = -3.28, BZ0 = -0.38, BGAP = 0.62, BCOLS = 3;
  var WALK = 1.25;             // 工人步行速度 m/s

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
  var gatePlate = null;

  /* 单筐 */
  var basket = null, basketPhase = 'none', phaseT = 0;

  /* 取果任务队列 */
  var jobs = [];               // { mesh, sx, sy, sz }
  var carried = null;          // 工人手上那颗

  var placedBaskets = [];
  var carries = [];

  var workerA = null, workerB = null;

  /* 工人 A 状态机 */
  var A = {
    state: 'idle',     // idle | toRack | reach | toBasket | drop | wait
    t: 0,
    job: null,
    dur: 0,
    from: new THREE.Vector3(),
    to: new THREE.Vector3()
  };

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
    var legs = [];
    for (var f = 0.04; f <= 0.97; f += 0.155) legs.push(f);
    legs.forEach(function (f) {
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

    var end = new THREE.Group();
    end.position.copy(posAt(0.02, 0)); end.rotation.z = TH;
    addBox(end, 0.012, 0.07, CW + 0.04, M.gate, new THREE.Vector3(0, 0.035, 0));
    lineGroup.add(end);

    var gateGroup = new THREE.Group();
    gateGroup.position.copy(posAt(LOAD_S, 0));
    gateGroup.rotation.z = TH;
    gatePlate = addBox(gateGroup, 0.03, 0.062, CW - 0.02, M.gate, new THREE.Vector3(0, 0.026, 0));
    lineGroup.add(gateGroup);

    // 摆筐托盘
    var pal = new THREE.Mesh(
      new THREE.BoxGeometry(BCOLS * BGAP + 0.30, 0.04, 2 * BGAP + 0.30), M.pallet);
    pal.position.set(BX0 + (BCOLS - 1) * BGAP / 2, 0.02, BZ0 + 0.5 * BGAP);
    pal.receiveShadow = true;
    lineGroup.add(pal);
  }

  /* ---------------- 塑料筐 ---------------- */
  var bOuter = null, bInner = null, bRib = null, bRing = null;

  function buildBasketGeos() {
    if (bOuter) return;
    var D = BASKET_D, h = 0.74 * D, rTop = D / 2, rBot = D * 0.40;
    var lip = D * 0.042, wall = D * 0.028, base = D * 0.05;

    var outerPts = [
      [0, 0], [rBot, 0], [rBot + wall * 0.4, base * 0.55],
      [rTop, h], [rTop + lip, h], [rTop + lip, h + D * 0.045],
      [rTop - wall, h + D * 0.045], [rBot + wall, base], [0, base]
    ].map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    bOuter = new THREE.LatheGeometry(outerPts, 40);

    var innerPts = [
      [0, base], [rBot + wall, base], [rTop - wall, h + D * 0.02]
    ].map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    bInner = new THREE.LatheGeometry(innerPts, 36);

    bRib = new THREE.BoxGeometry(D * 0.020, h * 0.78, D * 0.016);
    bRing = new THREE.TorusGeometry(D / 2 + D * 0.028, D * 0.014, 8, 30);
  }

  var basketSeq = 0;
  function makeBasket() {
    var id = ++basketSeq;
    var col = BASKET_COLORS[id % BASKET_COLORS.length];
    buildBasketGeos();
    var g = new THREE.Group();
    var matOuter = new THREE.MeshStandardMaterial({ color: col, roughness: 0.58, metalness: 0.04, side: THREE.DoubleSide });
    var matInner = new THREE.MeshStandardMaterial({
      color: new THREE.Color(col).multiplyScalar(0.74), roughness: 0.85, metalness: 0.02, side: THREE.DoubleSide
    });

    var body = new THREE.Mesh(bOuter, matOuter);
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    g.add(new THREE.Mesh(bInner, matInner));

    var D = BASKET_D, h = 0.74 * D, rMid = (D * 0.40 + D / 2) / 2;
    for (var i = 0; i < 14; i++) {
      var a = (i / 14) * Math.PI * 2;
      var rib = new THREE.Mesh(bRib, matOuter);
      rib.position.set(Math.cos(a) * rMid, h * 0.45 + D * 0.045, Math.sin(a) * rMid);
      rib.rotation.y = Math.PI / 2 - a;
      rib.castShadow = true;
      g.add(rib);
    }
    var ring = new THREE.Mesh(bRing, matOuter);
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

  function basketSlotLocal(i) {
    var innerR = Math.max(0.06, 0.42 * BASKET_D - 0.02);
    var r0 = innerR * 0.52;
    if (i < 4) {
      var a = i / 4 * Math.PI * 2 + 0.45;
      return new THREE.Vector3(Math.cos(a) * r0, 0.105, Math.sin(a) * r0);
    }
    var a2 = (i - 4) / 2 * Math.PI * 2;
    return new THREE.Vector3(Math.cos(a2) * r0 * 0.7, 0.262, Math.sin(a2) * r0 * 0.7);
  }

  /* ---------------- 工人 ---------------- */
  /* 工人：带髋关节、腰关节、肘关节的可动模型 */
  function makeWorker(vestColor, hatColor) {
    var root = new THREE.Group();
    var skin = new THREE.MeshStandardMaterial({ color: 0xd9a071, roughness: 0.85 });
    var vest = new THREE.MeshStandardMaterial({ color: vestColor, roughness: 0.72 });
    var pants = new THREE.MeshStandardMaterial({ color: 0x28323f, roughness: 0.88 });
    var hat = new THREE.MeshStandardMaterial({ color: hatColor, roughness: 0.55 });

    var HIP_Y = 0.78;

    /* ---- 腿：髋部枢轴 ---- */
    function leg(side) {
      var hip = new THREE.Group();
      hip.position.set(side * 0.10, HIP_Y, 0);
      var thigh = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.42, 0.155), pants);
      thigh.position.set(0, -0.21, 0); thigh.castShadow = true;
      hip.add(thigh);
      var knee = new THREE.Group();
      knee.position.set(0, -0.42, 0);
      var shin = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.36, 0.145), pants);
      shin.position.set(0, -0.18, 0); shin.castShadow = true;
      knee.add(shin);
      var shoe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.07, 0.24), M.pad);
      shoe.position.set(0, -0.36, 0.035); shoe.castShadow = true;
      knee.add(shoe);
      hip.add(knee);
      hip.userData.knee = knee;
      root.add(hip);
      return hip;
    }
    var legL = leg(-1), legR = leg(1);

    /* ---- 腰以上：整体可前倾 ---- */
    var waist = new THREE.Group();
    waist.position.set(0, HIP_Y, 0);
    root.add(waist);

    var torso = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.56, 0.24), vest);
    torso.position.set(0, 0.30, 0); torso.castShadow = true;
    waist.add(torso);

    var head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), skin);
    head.position.set(0, 0.68, 0); head.castShadow = true;
    waist.add(head);
    var cap = new THREE.Mesh(new THREE.SphereGeometry(0.118, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hat);
    cap.position.set(0, 0.70, 0); waist.add(cap);
    var brim = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.014, 18), hat);
    brim.position.set(0, 0.702, 0.015); waist.add(brim);

    /* ---- 手臂：肩枢轴 + 肘枢轴 ---- */
    function arm(side) {
      var shoulder = new THREE.Group();
      shoulder.position.set(side * 0.245, 0.50, 0);
      var upper = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.30, 0.105), vest);
      upper.position.set(0, -0.15, 0); upper.castShadow = true;
      shoulder.add(upper);

      var elbow = new THREE.Group();
      elbow.position.set(0, -0.30, 0);
      var fore = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.28, 0.095), skin);
      fore.position.set(0, -0.14, 0); fore.castShadow = true;
      elbow.add(fore);
      var hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), skin);
      hand.position.set(0, -0.30, 0);
      elbow.add(hand);
      shoulder.add(elbow);
      shoulder.userData.elbow = elbow;
      shoulder.userData.hand = hand;
      waist.add(shoulder);
      return shoulder;
    }
    var armL = arm(-1), armR = arm(1);

    root.userData = {
      legL: legL, legR: legR, waist: waist,
      armL: armL, armR: armR,
      walkAmt: 0, walkPhase: Math.random() * 6.28,
      reach: 0, bend: 0, elbow: 0,
      reachT: 0, bendT: 0, elbowT: 0,
      faceTarget: Math.PI, prevPos: new THREE.Vector3()
    };
    return root;
  }

  /* 每帧驱动：走路摆腿摆臂、抬手、弯腰、屈肘 */
  function updateWorker(w, dt) {
    if (!w) return;
    var u = w.userData;

    // 由实际位移推算行走量
    var v = u.prevPos.lengthSq() > 0 ? w.position.distanceTo(u.prevPos) / Math.max(dt, 1e-4) : 0;
    u.prevPos.copy(w.position);
    var want = (v > 0.12) ? Math.min(1, v / 1.15) : 0;
    u.walkAmt += (want - u.walkAmt) * Math.min(1, dt * 5);
    if (u.walkAmt > 0.04) u.walkPhase += dt * (5.0 + 2.6 * u.walkAmt);

    var k = Math.min(1, dt * 7);
    u.reach += (u.reachT - u.reach) * k;
    u.bend  += (u.bendT  - u.bend)  * k;
    u.elbow += (u.elbowT - u.elbow) * k;

    // 转向
    var d = u.faceTarget - w.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    w.rotation.y += d * Math.min(1, dt * 6);

    var sw = Math.sin(u.walkPhase);
    var amp = u.walkAmt;

    // 腿：交替摆动，膝盖轻微弯
    u.legL.rotation.x = sw * 0.55 * amp;
    u.legR.rotation.x = -sw * 0.55 * amp;
    u.legL.userData.knee.rotation.x = Math.max(0, -sw) * 0.55 * amp;
    u.legR.userData.knee.rotation.x = Math.max(0, sw) * 0.55 * amp;

    // 腰：走路轻微前倾 + 取放果时弯腰
    u.waist.rotation.x = u.bend * 0.78 + 0.05 * amp;

    // 手臂：基础前伸 + 走路反向摆臂
    var baseX = -u.reach * 1.75;
    var swingL = -sw * 0.42 * amp;
    var swingR = sw * 0.42 * amp;
    u.armL.rotation.x = baseX + swingL;
    u.armR.rotation.x = baseX + swingR;
    u.armL.rotation.z = 0.10 + u.reach * 0.20;
    u.armR.rotation.z = -0.10 - u.reach * 0.20;

    // 肘：弯曲
    u.armL.userData.elbow.rotation.x = -u.elbow * 1.15;
    u.armR.userData.elbow.rotation.x = -u.elbow * 1.15;
  }

  /* 手的世界坐标（取右手） */
  function handPos(w) {
    w.updateMatrixWorld(true);
    var p = new THREE.Vector3();
    var hand = w.userData.armR.userData.hand;
    hand.getWorldPosition(p);
    p.y += 0.05;
    return p;
  }

  /* ---------------- 工人 A：逐颗取果 ---------------- */
  function handoff(id, placement) {
    if (!placement || !placement.group) return false;
    jobs.push({
      mesh: placement.group,
      sx: placement.group.position.x,
      sy: placement.group.position.y,
      sz: placement.group.position.z
    });
    log('排队 +1  (共' + jobs.length + ')');
    return true;
  }

  function startNextJob() {
    if (!jobs.length) { A.state = 'idle'; A.job = null; return; }
    A.job = jobs.shift();
    A.state = 'toRack';
    A.t = 0;
    A.from.copy(workerA.position);
    // 站到货架前：x 对准格位，z 在货架前方
    A.to.set(A.job.sx, 0, 0.40);
    A.dur = Math.max(0.28, A.from.distanceTo(A.to) / WALK);
    var uA = workerA.userData;
    uA.faceTarget = Math.PI;      // 面向货架(-z)
    uA.reachT = 0; uA.bendT = 0; uA.elbowT = 0.10;
    log('走向货架 x=' + A.job.sx.toFixed(2));
  }

  function updatePickerA(dt) {
    if (!workerA) return;
    var w = workerA;

    if (A.state === 'idle') {
      // 回到待命点
      if (w.position.distanceTo(W1_HOME) > 0.02) {
        var dir = W1_HOME.clone().sub(w.position);
        var step = Math.min(1, (WALK * dt) / Math.max(0.001, dir.length()));
        w.position.addScaledVector(dir, step);
        w.userData.faceTarget = 0;
      }
      w.userData.reachT = 0; w.userData.bendT = 0; w.userData.elbowT = 0.1;
      if (jobs.length && basketPhase === 'fill') startNextJob();
      return;
    }

    A.t += dt;

    if (A.state === 'toRack') {
      var k = Math.min(1, A.t / A.dur);
      var e = k * k * (3 - 2 * k);
      w.position.lerpVectors(A.from, A.to, e);
      if (k >= 1) {
        A.state = 'reach'; A.t = 0;
        w.userData.reachT = 1.0;      // 手臂上举
        w.userData.elbowT = 0.25;
        w.userData.bendT = 0.05;
      }
      return;
    }

    if (A.state === 'reach') {
      // 抬手 0.35s，然后榴莲到手
      if (A.t > 0.35) {
        carried = A.job.mesh;
        carried.position.copy(handPos(w));
        A.state = 'carry';
        A.t = 0;
        w.userData.reachT = 0.30;
        w.userData.elbowT = 1.00;     // 屈肘捧着
        w.userData.bendT = 0.10;
        // 走向筐边
        A.from.copy(w.position);
        var bx = sToX(basket ? basket.s : LOAD_S);
        A.to.set(bx - 0.02, 0, Z_C - 0.62);
        A.dur = Math.max(0.30, A.from.distanceTo(A.to) / WALK);
        w.userData.faceTarget = 0;             // 面向滚筒线(+z)
        log('取到一颗，走向筐');
      }
      return;
    }

    if (A.state === 'carry') {
      var k2 = Math.min(1, A.t / A.dur);
      var e2 = k2 * k2 * (3 - 2 * k2);
      w.position.lerpVectors(A.from, A.to, e2);
      if (carried) carried.position.copy(handPos(w));
      if (k2 >= 1) {
        A.state = 'drop'; A.t = 0;
        w.userData.reachT = 0.55;
        w.userData.bendT = 0.62;      // 弯腰
        w.userData.elbowT = 0.55;
      }
      return;
    }

    if (A.state === 'wait') {
      // 筐还没就位：继续拿在手上等，绝不丢在半空
      if (carried) carried.position.copy(handPos(w));
      if (basketPhase === 'fill' && basket && basket.load.length < FILL_MAX) {
        A.state = 'drop'; A.t = 0;
      }
      return;
    }

    if (A.state === 'drop') {
      if (A.t > 0.30 && carried) {
        if (basketPhase === 'fill' && basket && basket.load.length < FILL_MAX) {
          var idx = basket.load.length;
          var local = basketSlotLocal(idx);
          basket.mesh.add(carried);
          carried.position.copy(local);
          carried.rotation.set((Math.random() - .5) * .5, Math.random() * 6.28, (Math.random() - .5) * .5);
          basket.load.push(carried);
          log('入筐 ' + basket.load.length + '/' + FILL_MAX);
        } else {
          // 筐不可用：拿在手上等下一只筐
          A.state = 'wait';
          log('等新筐…');
          return;
        }
        carried = null;
        A.state = 'idle';
        A.t = 0;
        w.userData.reachT = 0;
        w.userData.bendT = 0;
        w.userData.elbowT = 0.1;
        w.userData.faceTarget = 0;
      }
      return;
    }
  }

  /* ---------------- 筐运动 ---------------- */
  function updateBasket(dt) {
    phaseT += dt;
    if (!basket) return;

    if (basketPhase === 'incoming') {
      basket.v = Math.min(0.62, basket.v + 1.2 * dt);
      basket.s -= basket.v * dt;
      if (basket.s <= LOAD_S) { basket.s = LOAD_S; basket.v = 0; basketPhase = 'fill'; phaseT = 0; log('新筐就位'); }
    } else if (basketPhase === 'fill') {
      if (basket.load.length >= FILL_MAX) { basketPhase = 'slide'; phaseT = 0; basket.v = 0; log('装满，放行'); }
    } else if (basketPhase === 'slide') {
      basket.v = Math.min(0.72, basket.v + 1.5 * dt);
      basket.s -= basket.v * dt;
      if (basket.s <= END_S) { basket.s = END_S; basket.v = 0; basketPhase = 'unload'; phaseT = 0; }
    } else if (basketPhase === 'unload') {
      if (phaseT > 0.5) {
        carryBasketAway();     // 内部会把 basket 置空
        return;                // 必须提前返回，否则下面读空
      }
    }

    if (!basket) return;
    var p = posAt(basket.s, -0.004);
    basket.mesh.position.copy(p);
    basket.mesh.rotation.z = TH;

    if (gatePlate) {
      var target = (basketPhase === 'fill' || basketPhase === 'incoming') ? 0 : -0.062;
      gatePlate.position.y += (0.026 + target - gatePlate.position.y) * Math.min(1, dt * 8);
    }
  }

  /* ---------------- 工人 B：搬整筐 ---------------- */
  function slotPos(i) {
    var col = i % BCOLS, row = Math.floor(i / BCOLS);
    return new THREE.Vector3(BX0 + col * BGAP, 0.04, BZ0 + row * BGAP);
  }

  function carryBasketAway() {
    if (!basket) return;
    var idx = placedBaskets.length;
    var target = slotPos(idx);
    carries.push({
      obj: basket.mesh, t: 0, dur: 1.5,
      from: basket.mesh.position.clone(), to: target,
      fromRot: basket.mesh.rotation.z
    });
    placedBaskets.push({ mesh: basket.mesh, load: basket.load });
    basket.load = [];
    basket = null;
    basketPhase = 'none';
    if (workerB) {
      workerB.userData.reachT = 0.70;
      workerB.userData.bendT = 0.40;
      workerB.userData.elbowT = 0.85;
    }
    log('工人B 搬走整筐 → 第' + (idx + 1) + '位');

    // 超过 6 只：整体前移，最旧的撤走
    if (placedBaskets.length > 6) {
      var old = placedBaskets.shift();
      detachTree(old.mesh);
      for (var i = 0; i < placedBaskets.length; i++) {
        var pb = placedBaskets[i];
        carries.push({
          obj: pb.mesh, t: 0, dur: 0.6,
          from: pb.mesh.position.clone(), to: slotPos(i),
          fromRot: pb.mesh.rotation.z
        });
      }
    }

    setTimeout(function () {
      if (basketPhase === 'none' && !basket) spawnBasket(CL - 0.12, 'incoming');
    }, 700);
  }

  function updateCarries(dt) {
    for (var i = carries.length - 1; i >= 0; i--) {
      var c = carries[i];
      c.t += dt;
      var k = Math.min(1, c.t / c.dur);
      var e = k * k * (3 - 2 * k);
      c.obj.position.lerpVectors(c.from, c.to, e);
      c.obj.position.y += Math.sin(Math.PI * e) * 0.36;
      c.obj.rotation.z = c.fromRot * (1 - e);
      if (k >= 1) {
        c.obj.position.copy(c.to);
        c.obj.rotation.z = 0;
        carries.splice(i, 1);
        if (workerB && carries.length === 0) {
          workerB.userData.reachT = 0;
          workerB.userData.bendT = 0;
          workerB.userData.elbowT = 0.1;
        }
      }
    }
  }

  /* ---------------- 滚筒转动 ---------------- */
  function updateRollers(dt) {
    if (!rollerMesh) return;
    var spinning = basketPhase === 'incoming' || basketPhase === 'slide';
    rollerPhi += dt * (spinning ? 7.0 : 2.0);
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
  var tickErr = null;
  function tick() {
    var now = performance.now();
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    try {
      if (state && state.ready) {
        updateRollers(dt);
        if (basket || basketPhase !== 'none') updateBasket(dt);
        updatePickerA(dt);
        updateWorker(workerA, dt);
        updateWorker(workerB, dt);
        updateCarries(dt);
      }
    } catch (e) {
      tickErr = (e && e.message) || String(e);
      if (!tickErr.__logged) { tickErr.__logged = true; log('ERR ' + tickErr); }
    }
    requestAnimationFrame(tick);
  }

  /* ---------------- 自动演示驱动 ---------------- */
  var autoBusy = false, autoSideFlip = 0, autoRounds = 0;

  function startAutoDemo() {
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
                Promise.resolve(runOnlineSolve()).catch(function () {});
              }
            } catch (e) {}
          }, 8000);
        }, 900);
      } catch (e) {}
    }, 900);

    // 常驻驱动：队列空了就继续取下一组；整批取完就补位重算
    setInterval(function () {
      if (autoBusy) return;
      // 手头还有活就不打扰
      if (jobs.length || carried || carries.length) return;
      if (basketPhase !== 'fill' && basketPhase !== 'incoming') return;

      try {
        if (window.__rackHasPlan) {
          autoBusy = true;
          autoSideFlip++;
          // A/B 轮流，避免某一面取完后卡住
          var side = (autoSideFlip % 2) ? 'A' : 'B';
          try { if (typeof pickPlanGroup === 'function') pickPlanGroup(side); } catch (e) {}
          setTimeout(function () { autoBusy = false; }, 900);
        } else if (autoRounds < 30) {
          // 方案已取完 → 补位上架 → 重新计算 → 继续取
          autoBusy = true;
          autoRounds++;
          var beforeOnRack = 0;
          try {
            if (window.__rackDiag) beforeOnRack = window.__rackDiag().onRack || 0;
          } catch (e) {}
          try { if (typeof startRoundLoad === 'function') startRoundLoad(); } catch (e) {}
          setTimeout(function () {
            var afterOnRack = 0;
            try {
              if (window.__rackDiag) afterOnRack = window.__rackDiag().onRack || 0;
            } catch (e) {}
            if (afterOnRack <= beforeOnRack) {
              // 没有新果可上，说明整批已经用完，停止自动循环
              autoRounds = 999;
              autoBusy = false;
              log('整批已取完，自动演示结束');
              return;
            }
            try {
              if (typeof runOnlineSolve === 'function') {
                Promise.resolve(runOnlineSolve()).catch(function () {});
              }
            } catch (e) {}
            setTimeout(function () { autoBusy = false; }, 2500);
          }, 7000);
        }
      } catch (e) { autoBusy = false; }
    }, 2200);
  }

  /* ---------------- 启动 ---------------- */
  function build() {
    try {
      if (typeof window.camRadiusFor === 'function' && !window.camRadiusFor.__cv) {
        var orig = window.camRadiusFor;
        var patched = function (base) { return +(orig(base) * 2.30).toFixed(2); };
        patched.__cv = true;
        window.camRadiusFor = patched;
      }
    } catch (e) {}

    buildLine();
    scene.add(lineGroup);

    workerA = makeWorker(0xff8a1f, 0xf2c53d);
    workerA.position.copy(W1_HOME);
    workerA.rotation.y = Math.PI;
    workerA.userData.faceTarget = Math.PI;
    lineGroup.add(workerA);

    workerB = makeWorker(0x39a9e0, 0xf2c53d);
    workerB.position.copy(W2_POS);
    workerB.rotation.y = Math.PI;
    workerB.userData.faceTarget = Math.PI;
    lineGroup.add(workerB);

    spawnBasket(CL - 0.12, 'incoming');

    try {
      var R2 = (typeof camRadiusFor === 'function') ? camRadiusFor(3.0) : 7.4;
      var TH2 = 0.54, PH2 = 0.74;
      if (typeof cam !== 'undefined' && cam) {
        cam.target.set(-0.85, 0.86, 0.72);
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
        aState: A.state, phase: basketPhase,
        inBasket: basket ? basket.load.length : 0,
        placed: placedBaskets.length,
        queue: jobs.length,
        carrying: !!carried
      };
    };

    try {
      if (/[?&]debug=1/.test(location.search)) {
        var box = document.createElement('div');
        box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;' +
          'background:rgba(0,0,0,.76);color:#c6ff5c;font:11px/1.45 ui-monospace,monospace;' +
          'padding:6px 9px;border-radius:7px;white-space:pre;pointer-events:none';
        document.body.appendChild(box);
        setInterval(function () {
          var s = window.__cvStats();
          box.textContent =
            'A:' + s.aState + '  筐:' + s.phase + ' (' + s.inBasket + '/' + FILL_MAX + ')' +
            '\n已摆:' + s.placed + '  排队:' + s.queue + '  手上:' + (s.carrying ? 1 : 0) +
            (tickErr ? ('\nERR ' + tickErr) : '') +
            '\n' + LOG.slice(-3).join('\n');
        }, 350);
      }
    } catch (e) {}

    requestAnimationFrame(tick);

    /* 自动演示：自动跑完整批，持续取果不中断 */
    try {
      if (/[?&]auto=1/.test(location.search)) {
        startAutoDemo();
      }
    } catch (e) {}
  }
})();
