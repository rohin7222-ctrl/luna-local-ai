import * as THREE from "three";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

function createWoodPlankTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#8a6854";
  ctx.fillRect(0, 0, 512, 512);

  const plankHeight = 64;
  for (let row = 0; row < 8; row += 1) {
    const y = row * plankHeight;
    const shade = (row % 3 - 1) * 8;
    ctx.fillStyle = `rgb(${138 + shade}, ${104 + shade}, ${84 + shade})`;
    ctx.fillRect(0, y, 512, plankHeight - 2);

    ctx.strokeStyle = "rgba(65, 42, 30, 0.14)";
    ctx.lineWidth = 1;
    for (let g = 0; g < 10; g += 1) {
      const gy = y + 6 + g * 5.5;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(170, gy + (g % 2 ? 2 : -2), 340, gy + (g % 2 ? -2 : 2), 512, gy);
      ctx.stroke();
    }

    ctx.fillStyle = "rgba(42, 28, 22, 0.45)";
    ctx.fillRect(0, y + plankHeight - 2, 512, 2);
    const offset = (row % 2) * 256 + 128;
    ctx.fillRect(offset % 512, y, 2, plankHeight);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFabricTexture(baseHex, weaveAlpha = 0.08) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 128, 128);

  ctx.fillStyle = `rgba(255, 255, 255, ${weaveAlpha})`;
  for (let i = 0; i < 128; i += 4) {
    ctx.fillRect(i, 0, 1, 128);
    ctx.fillRect(0, i, 128, 1);
  }
  ctx.fillStyle = `rgba(20, 12, 36, ${weaveAlpha})`;
  for (let i = 2; i < 128; i += 4) {
    ctx.fillRect(i, 0, 1, 128);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftLightBeamTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "rgba(255, 255, 255, 0.55)");
  grad.addColorStop(0.5, "rgba(255, 255, 255, 0.22)");
  grad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.globalCompositeOperation = "destination-in";
  const sideGrad = ctx.createLinearGradient(0, 0, 256, 0);
  sideGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
  sideGrad.addColorStop(0.22, "rgba(255, 255, 255, 1)");
  sideGrad.addColorStop(0.78, "rgba(255, 255, 255, 1)");
  sideGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = sideGrad;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRadialGlowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, "rgba(255, 248, 232, 0.95)");
  grad.addColorStop(0.35, "rgba(255, 224, 178, 0.42)");
  grad.addColorStop(1, "rgba(255, 224, 178, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawRealisticCloud(ctx, x, y, scale, topColor, bottomColor) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const puffs = [
    [-42, 10, 20], [-20, 0, 26], [8, -4, 30], [34, 4, 24], [52, 12, 17]
  ];
  const underGrad = ctx.createLinearGradient(0, -10, 0, 32);
  underGrad.addColorStop(0, topColor);
  underGrad.addColorStop(1, bottomColor);
  ctx.fillStyle = underGrad;
  ctx.beginPath();
  for (const [px, py, pr] of puffs) {
    ctx.moveTo(px + pr, py);
    ctx.arc(px, py, pr, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.restore();
}

function drawHorizonSilhouette(ctx, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 512);
  ctx.lineTo(0, 474);
  for (let x = 0; x <= 512; x += 16) {
    const h = 472 - Math.sin(x * 0.025) * 8 - Math.cos(x * 0.08) * 5;
    ctx.lineTo(x, h);
  }
  ctx.lineTo(512, 512);
  ctx.closePath();
  ctx.fill();
}

function drawSkyFrame(ctx, phase, elapsedSec) {
  const W = 512;
  const H = 512;
  const grad = ctx.createLinearGradient(0, 0, 0, H);

  if (phase === "morning") {
    grad.addColorStop(0, "#3b82d6");
    grad.addColorStop(0.42, "#7cc2f5");
    grad.addColorStop(0.76, "#cde8fc");
    grad.addColorStop(1, "#ffe5be");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    const sx = 148;
    const sy = 192;
    const pulse = 1 + Math.sin(elapsedSec * 0.9) * 0.04;
    const corona = ctx.createRadialGradient(sx, sy, 10, sx, sy, 130 * pulse);
    corona.addColorStop(0, "rgba(255, 253, 240, 1)");
    corona.addColorStop(0.14, "rgba(255, 245, 205, 0.85)");
    corona.addColorStop(0.38, "rgba(255, 224, 168, 0.32)");
    corona.addColorStop(1, "rgba(255, 224, 168, 0)");
    ctx.fillStyle = corona;
    ctx.fillRect(0, 40, 300, 300);

    const c1 = (elapsedSec * 9) % 640 - 90;
    const c2 = (elapsedSec * 5.5 + 260) % 640 - 90;
    drawRealisticCloud(ctx, c1, 275, 1.15, "rgba(255, 252, 246, 0.82)", "rgba(205, 220, 240, 0.55)");
    drawRealisticCloud(ctx, c2, 205, 0.85, "rgba(255, 252, 248, 0.72)", "rgba(195, 215, 238, 0.45)");
    drawHorizonSilhouette(ctx, "rgba(62, 68, 96, 0.42)");
  } else if (phase === "afternoon") {
    grad.addColorStop(0, "#1d6fd1");
    grad.addColorStop(0.45, "#59a8eb");
    grad.addColorStop(0.82, "#aad9fa");
    grad.addColorStop(1, "#e2f2ff");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    const sx = 258;
    const sy = 112;
    const pulse = 1 + Math.sin(elapsedSec * 0.8) * 0.03;
    const corona = ctx.createRadialGradient(sx, sy, 12, sx, sy, 135 * pulse);
    corona.addColorStop(0, "rgba(255, 255, 248, 1)");
    corona.addColorStop(0.14, "rgba(255, 250, 222, 0.88)");
    corona.addColorStop(0.38, "rgba(255, 244, 204, 0.3)");
    corona.addColorStop(1, "rgba(255, 244, 204, 0)");
    ctx.fillStyle = corona;
    ctx.fillRect(100, 0, 320, 270);

    const c1 = (elapsedSec * 11) % 660 - 100;
    const c2 = (elapsedSec * 7 + 220) % 660 - 100;
    const c3 = (elapsedSec * 4.5 + 430) % 660 - 100;
    drawRealisticCloud(ctx, c1, 290, 1.3, "rgba(255, 255, 255, 0.9)", "rgba(190, 212, 236, 0.7)");
    drawRealisticCloud(ctx, c2, 220, 0.95, "rgba(255, 255, 255, 0.82)", "rgba(195, 216, 238, 0.6)");
    drawRealisticCloud(ctx, c3, 345, 0.78, "rgba(255, 255, 255, 0.7)", "rgba(200, 220, 242, 0.5)");
    drawHorizonSilhouette(ctx, "rgba(56, 76, 108, 0.35)");
  } else if (phase === "evening") {
    grad.addColorStop(0, "#241d4f");
    grad.addColorStop(0.35, "#6b3e75");
    grad.addColorStop(0.68, "#d96a68");
    grad.addColorStop(0.88, "#f7a45c");
    grad.addColorStop(1, "#ffe099");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    const sx = 340;
    const sy = 342;
    const pulse = 1 + Math.sin(elapsedSec * 1.1) * 0.04;
    const corona = ctx.createRadialGradient(sx, sy, 14, sx, sy, 145 * pulse);
    corona.addColorStop(0, "rgba(255, 246, 212, 1)");
    corona.addColorStop(0.16, "rgba(255, 198, 120, 0.85)");
    corona.addColorStop(0.45, "rgba(245, 118, 86, 0.34)");
    corona.addColorStop(1, "rgba(245, 118, 86, 0)");
    ctx.fillStyle = corona;
    ctx.fillRect(180, 180, 320, 320);

    const c1 = (elapsedSec * 8) % 660 - 100;
    const c2 = (elapsedSec * 5 + 310) % 660 - 100;
    drawRealisticCloud(ctx, c1, 215, 1.1, "rgba(255, 195, 165, 0.65)", "rgba(92, 54, 98, 0.65)");
    drawRealisticCloud(ctx, c2, 280, 0.85, "rgba(255, 210, 170, 0.55)", "rgba(105, 60, 102, 0.55)");
    drawHorizonSilhouette(ctx, "rgba(32, 20, 44, 0.72)");
  } else {
    grad.addColorStop(0, "#050714");
    grad.addColorStop(0.48, "#0e1230");
    grad.addColorStop(0.82, "#1c204d");
    grad.addColorStop(1, "#2a2b61");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(256, 220);
    ctx.rotate(-0.45);
    const mw = ctx.createLinearGradient(0, -90, 0, 90);
    mw.addColorStop(0, "rgba(110, 125, 215, 0)");
    mw.addColorStop(0.5, "rgba(130, 145, 235, 0.13)");
    mw.addColorStop(1, "rgba(110, 125, 215, 0)");
    ctx.fillStyle = mw;
    ctx.fillRect(-350, -90, 700, 180);
    ctx.restore();

    for (let i = 0; i < 95; i += 1) {
      const sx = ((i * 137) % 496) + 8;
      const sy = ((i * 89) % 410) + 8;
      const isBright = i % 11 === 0;
      const r = isBright ? 2.1 : i % 3 === 0 ? 1.3 : 0.85;
      const twinkle = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(elapsedSec * (1.2 + (i % 5) * 0.55) + i * 1.7));
      const tint = i % 4 === 0 ? "210, 225, 255" : i % 7 === 0 ? "255, 236, 210" : "248, 248, 255";
      ctx.fillStyle = `rgba(${tint}, ${twinkle.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();

      if (isBright) {
        ctx.strokeStyle = `rgba(${tint}, ${(twinkle * 0.45).toFixed(2)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sx - 6, sy);
        ctx.lineTo(sx + 6, sy);
        ctx.moveTo(sx, sy - 6);
        ctx.lineTo(sx, sy + 6);
        ctx.stroke();
      }
    }

    const mx = 365;
    const my = 132;
    const mr = 32;
    const halo = ctx.createRadialGradient(mx, my, mr * 0.8, mx, my, mr * 3.8);
    halo.addColorStop(0, "rgba(235, 238, 255, 0.52)");
    halo.addColorStop(0.35, "rgba(175, 185, 255, 0.18)");
    halo.addColorStop(1, "rgba(175, 185, 255, 0)");
    ctx.fillStyle = halo;
    ctx.fillRect(mx - 130, my - 130, 260, 260);

    ctx.save();
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.clip();
    const moonDisc = ctx.createRadialGradient(mx - 9, my - 9, 4, mx, my, mr);
    moonDisc.addColorStop(0, "#fffef6");
    moonDisc.addColorStop(0.7, "#e8e6dc");
    moonDisc.addColorStop(1, "#bfc0cc");
    ctx.fillStyle = moonDisc;
    ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);

    ctx.fillStyle = "rgba(130, 134, 154, 0.28)";
    for (const [cx, cy, cr] of [[-8, -6, 8], [7, 5, 10], [-12, 11, 5], [10, -10, 6], [0, 2, 4]]) {
      ctx.beginPath();
      ctx.arc(mx + cx, my + cy, cr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const c1 = (elapsedSec * 6) % 660 - 100;
    drawRealisticCloud(ctx, c1, 245, 1.05, "rgba(70, 76, 128, 0.35)", "rgba(22, 24, 52, 0.42)");
    drawHorizonSilhouette(ctx, "rgba(10, 11, 28, 0.85)");
  }
}

function createAnimatedSky() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  drawSkyFrame(ctx, "night", 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return {
    texture: tex,
    render(phase, elapsedSec) {
      drawSkyFrame(ctx, phase, elapsedSec);
      tex.needsUpdate = true;
    }
  };
}

function pbrBox(group, size, position, materialOrOptions) {
  const material = materialOrOptions.isMaterial
    ? materialOrOptions
    : new THREE.MeshStandardMaterial({
      color: materialOrOptions.color ?? 0xffffff,
      map: materialOrOptions.map || null,
      roughness: materialOrOptions.roughness ?? 0.78,
      metalness: materialOrOptions.metalness ?? 0.05
    });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  if (materialOrOptions.rotationZ) mesh.rotation.z = materialOrOptions.rotationZ;
  if (materialOrOptions.isShell) mesh.userData.noCastShadow = true;
  group.add(mesh);
  return mesh;
}

function createRealisticWindow(group, x, y, z) {
  const animatedSky = createAnimatedSky();
  const skyMat = new THREE.MeshBasicMaterial({ map: animatedSky.texture });
  const skyPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.44, 1.24), skyMat);
  skyPlane.position.set(x, y, z + 0.02);
  skyPlane.userData.noCastShadow = true;
  skyPlane.userData.noReceiveShadow = true;
  group.add(skyPlane);

  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(1.44, 1.24),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.08,
      metalness: 0.15,
      transparent: true,
      opacity: 0.14
    })
  );
  glass.position.set(x, y, z + 0.036);
  glass.userData.noCastShadow = true;
  glass.userData.noReceiveShadow = true;
  group.add(glass);

  const beamTex = createSoftLightBeamTexture();
  const beamMat = new THREE.MeshBasicMaterial({
    map: beamTex,
    color: 0xe2dcff,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  for (let layer = 0; layer < 2; layer += 1) {
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.52 + layer * 0.22, 2.75), beamMat);
    beam.position.set(x, y - 0.68, z + 0.85 + layer * 0.12);
    beam.rotation.x = -0.78;
    beam.userData.noCastShadow = true;
    beam.userData.noReceiveShadow = true;
    group.add(beam);
  }

  const floorPoolMat = new THREE.MeshBasicMaterial({
    map: createRadialGlowTexture(),
    color: 0xe2dcff,
    transparent: true,
    opacity: 0.18,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const floorPool = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.8), floorPoolMat);
  floorPool.rotation.x = -Math.PI / 2;
  floorPool.position.set(x, 0.008, z + 1.25);
  floorPool.userData.noCastShadow = true;
  floorPool.userData.noReceiveShadow = true;
  group.add(floorPool);

  const frameMat = new THREE.MeshStandardMaterial({ color: 0xf1ecf7, roughness: 0.38, metalness: 0.06 });
  pbrBox(group, [1.54, 0.07, 0.1], [x, y - 0.64, z + 0.05], frameMat);
  pbrBox(group, [1.54, 0.06, 0.08], [x, y + 0.63, z + 0.045], frameMat);
  pbrBox(group, [0.06, 1.3, 0.08], [x - 0.74, y, z + 0.045], frameMat);
  pbrBox(group, [0.06, 1.3, 0.08], [x + 0.74, y, z + 0.045], frameMat);
  pbrBox(group, [0.03, 1.24, 0.035], [x, y, z + 0.045], frameMat);
  pbrBox(group, [1.44, 0.03, 0.035], [x, y + 0.04, z + 0.045], frameMat);

  const rodMat = new THREE.MeshStandardMaterial({ color: 0x3b334d, roughness: 0.32, metalness: 0.72 });
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 2.28, 12), rodMat);
  rod.rotation.z = Math.PI / 2;
  rod.position.set(x, y + 0.78, z + 0.16);
  group.add(rod);

  const curtainMat = new THREE.MeshStandardMaterial({
    map: createFabricTexture("#7d67a8", 0.1),
    roughness: 0.92,
    metalness: 0.0
  });
  for (const side of [-1, 1]) {
    for (let fold = 0; fold < 4; fold += 1) {
      const pleat = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.052, 1.74, 10), curtainMat);
      pleat.position.set(x + side * (0.81 + fold * 0.072), y - 0.09, z + 0.16 + (fold % 2) * 0.015);
      group.add(pleat);
    }
  }

  return { animatedSky, skyMat, beamMat, floorPoolMat };
}

function createClockFaceTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#faf7ff";
  ctx.fillRect(0, 0, 256, 256);

  ctx.save();
  ctx.translate(128, 128);
  for (let i = 0; i < 60; i += 1) {
    const angle = (i / 60) * Math.PI * 2;
    const isHour = i % 5 === 0;
    ctx.save();
    ctx.rotate(angle);
    ctx.strokeStyle = isHour ? "#32264a" : "#b8add1";
    ctx.lineWidth = isHour ? 4 : 1.5;
    ctx.beginPath();
    ctx.moveTo(0, isHour ? -102 : -110);
    ctx.lineTo(0, -118);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWallClock(group, x, y, z) {
  const clockGroup = new THREE.Group();
  clockGroup.position.set(x, y, z);

  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.21, 0.21, 0.036, 32),
    new THREE.MeshStandardMaterial({ color: 0x3b2f52, roughness: 0.32, metalness: 0.5 })
  );
  rim.rotation.x = Math.PI / 2;
  clockGroup.add(rim);

  const face = new THREE.Mesh(
    new THREE.CircleGeometry(0.185, 32),
    new THREE.MeshStandardMaterial({ map: createClockFaceTexture(), roughness: 0.65 })
  );
  face.position.z = 0.02;
  face.userData.noCastShadow = true;
  clockGroup.add(face);

  const handMat = new THREE.MeshStandardMaterial({ color: 0x261d38, roughness: 0.35, metalness: 0.2 });
  const secondMat = new THREE.MeshStandardMaterial({ color: 0xd94f70, roughness: 0.3, metalness: 0.2 });

  const hourPivot = new THREE.Group();
  hourPivot.position.z = 0.026;
  const hourHand = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.09, 0.006), handMat);
  hourHand.position.y = 0.038;
  hourPivot.add(hourHand);

  const minutePivot = new THREE.Group();
  minutePivot.position.z = 0.03;
  const minuteHand = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.135, 0.006), handMat);
  minuteHand.position.y = 0.058;
  minutePivot.add(minuteHand);

  const secondPivot = new THREE.Group();
  secondPivot.position.z = 0.034;
  const secondHand = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.155, 0.004), secondMat);
  secondHand.position.y = 0.055;
  secondPivot.add(secondHand);

  const pin = new THREE.Mesh(
    new THREE.SphereGeometry(0.013, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xd94f70, metalness: 0.5 })
  );
  pin.position.z = 0.037;
  clockGroup.add(hourPivot, minutePivot, secondPivot, pin);
  group.add(clockGroup);

  return {
    update(date = new Date()) {
      const hours = (date.getHours() % 12) + date.getMinutes() / 60;
      const minutes = date.getMinutes() + date.getSeconds() / 60;
      const seconds = date.getSeconds();
      hourPivot.rotation.z = -(hours / 12) * Math.PI * 2;
      minutePivot.rotation.z = -(minutes / 60) * Math.PI * 2;
      secondPivot.rotation.z = -(seconds / 60) * Math.PI * 2;
      hourPivot.updateMatrix();
      minutePivot.updateMatrix();
      secondPivot.updateMatrix();
    }
  };
}

function createRealisticBed(group, x, z) {
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x9c7b67, roughness: 0.48, metalness: 0.04 });
  const woodTrimMat = new THREE.MeshStandardMaterial({ color: 0x7d5f4e, roughness: 0.52, metalness: 0.05 });
  const mattressMat = new THREE.MeshStandardMaterial({ map: createFabricTexture("#f7f4fc", 0.06), roughness: 0.88 });
  const sheetMat = new THREE.MeshStandardMaterial({ map: createFabricTexture("#ffffff", 0.05), roughness: 0.85 });
  const duvetMat = new THREE.MeshStandardMaterial({ map: createFabricTexture("#866cb8", 0.1), roughness: 0.9 });
  const pillowMat = new THREE.MeshStandardMaterial({ map: createFabricTexture("#fcfaff", 0.06), roughness: 0.86 });

  for (const lx of [x - 0.5, x + 0.5]) {
    for (const lz of [z - 0.82, z + 0.82]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.022, 0.14, 10), woodTrimMat);
      leg.position.set(lx, 0.07, lz);
      group.add(leg);
    }
  }

  pbrBox(group, [1.14, 0.14, 1.78], [x, 0.21, z], woodMat);
  pbrBox(group, [0.06, 0.34, 1.78], [x + 0.55, 0.28, z], woodTrimMat);
  pbrBox(group, [0.08, 0.84, 1.84], [x - 0.56, 0.52, z], woodMat);
  pbrBox(group, [0.1, 0.06, 1.88], [x - 0.56, 0.95, z], woodTrimMat);
  pbrBox(group, [0.04, 0.48, 1.66], [x - 0.51, 0.65, z], duvetMat);
  pbrBox(group, [1.04, 0.18, 1.7], [x + 0.01, 0.37, z], mattressMat);
  pbrBox(group, [0.76, 0.05, 1.72], [x + 0.17, 0.47, z], sheetMat);
  pbrBox(group, [0.68, 0.07, 1.74], [x + 0.22, 0.48, z], duvetMat);
  pbrBox(group, [0.05, 0.17, 1.74], [x + 0.54, 0.41, z], duvetMat);

  const duvetEdge = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.74, 12), duvetMat);
  duvetEdge.rotation.x = Math.PI / 2;
  duvetEdge.position.set(x - 0.12, 0.48, z);
  group.add(duvetEdge);

  for (const pz of [z - 0.36, z + 0.36]) {
    const pillow = new THREE.Mesh(new THREE.SphereGeometry(0.28, 18, 12), pillowMat);
    pillow.scale.set(0.65, 0.26, 0.98);
    pillow.rotation.z = -0.22;
    pillow.position.set(x - 0.33, 0.51, pz);
    group.add(pillow);
  }
}

function createRealisticCupboard(group, x, z) {
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xe6dff0, roughness: 0.48, metalness: 0.05 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x876cb8, roughness: 0.42, metalness: 0.12 });
  const handleMat = new THREE.MeshStandardMaterial({ color: 0xd8c29d, roughness: 0.25, metalness: 0.8 });

  pbrBox(group, [0.98, 1.88, 0.54], [x, 0.94, z], woodMat);
  pbrBox(group, [0.45, 1.72, 0.03], [x - 0.24, 0.96, z + 0.275], { color: 0xf4effc, roughness: 0.44 });
  pbrBox(group, [0.45, 1.72, 0.03], [x + 0.24, 0.96, z + 0.275], { color: 0xf4effc, roughness: 0.44 });
  pbrBox(group, [1.04, 0.06, 0.58], [x, 1.9, z], trimMat);

  for (const hx of [x - 0.06, x + 0.06]) {
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 8), handleMat);
    handle.position.set(hx, 0.98, z + 0.305);
    group.add(handle);
  }
}

function createRoomShell(group) {
  const floorTex = createWoodPlankTexture();
  const wallMat = new THREE.MeshStandardMaterial({ map: createFabricTexture("#4a4069", 0.03), roughness: 0.88 });
  const wallSideMat = new THREE.MeshStandardMaterial({ map: createFabricTexture("#534875", 0.03), roughness: 0.88 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xeee8f7, roughness: 0.48 });

  pbrBox(group, [5.0, 0.12, 4.0], [0, -0.06, 1.8], { map: floorTex, color: 0xffffff, roughness: 0.46, metalness: 0.04, isShell: true });
  pbrBox(group, [5.0, 2.9, 0.14], [0, 1.45, 0.0], wallMat).userData.noCastShadow = true;
  pbrBox(group, [0.14, 2.9, 4.0], [-2.45, 1.45, 1.8], wallSideMat).userData.noCastShadow = true;
  pbrBox(group, [0.14, 2.9, 4.0], [2.45, 1.45, 1.8], wallMat).userData.noCastShadow = true;
  pbrBox(group, [5.0, 0.12, 4.0], [0, 2.96, 1.8], { color: 0x382f52, roughness: 0.95, isShell: true });

  pbrBox(group, [4.85, 0.1, 0.04], [0, 0.05, 0.08], trimMat).userData.noCastShadow = true;
  pbrBox(group, [0.04, 0.1, 3.85], [-2.37, 0.05, 1.8], trimMat).userData.noCastShadow = true;
  pbrBox(group, [0.04, 0.1, 3.85], [2.37, 0.05, 1.8], trimMat).userData.noCastShadow = true;

  const windowRig = createRealisticWindow(group, -0.05, 1.65, 0.07);
  createRealisticBed(group, -1.8, 1.55);
  createRealisticCupboard(group, -1.78, 0.38);
  const wallClock = createWallClock(group, 1.19, 2.04, 0.09);
  wallClock.group.scale.setScalar(0.86);

  const cord = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, 0.35, 8),
    new THREE.MeshStandardMaterial({ color: 0x2d243b, roughness: 0.5 })
  );
  cord.position.set(0, 2.75, 1.65);
  cord.userData.noCastShadow = true;
  const shade = new THREE.Mesh(
    new THREE.ConeGeometry(0.22, 0.16, 20, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xf4ecf9, roughness: 0.4, side: THREE.DoubleSide })
  );
  shade.position.set(0, 2.55, 1.65);
  shade.userData.noCastShadow = true;
  const ceilingBulbMat = new THREE.MeshBasicMaterial({ color: 0xffe4b8 });
  const ceilingBulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 8), ceilingBulbMat);
  ceilingBulb.position.set(0, 2.5, 1.65);
  ceilingBulb.userData.noCastShadow = true;
  ceilingBulb.userData.noReceiveShadow = true;

  // Keep ceilingLight castShadow false to avoid 6-pass PointLight GPU heat on laptop/mobile
  const ceilingLight = new THREE.PointLight(0xffd7ad, 0, 9.5, 1.4);
  ceilingLight.position.set(0, 2.42, 1.65);

  const windowFill = new THREE.PointLight(0xdcd4ff, 1.5, 8, 1.4);
  windowFill.position.set(-0.05, 2.0, 1.15);

  const ceilingHaloMat = new THREE.SpriteMaterial({
    map: createRadialGlowTexture(),
    color: 0xffd7a1,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const ceilingHalo = new THREE.Sprite(ceilingHaloMat);
  ceilingHalo.scale.set(0.75, 0.75, 1);
  ceilingHalo.position.set(0, 2.5, 1.65);

  group.add(cord, shade, ceilingBulb, ceilingHalo, ceilingLight, windowFill);

  let currentPhase = "night";
  let lastSkyRenderMs = 0;

  return {
    wallClock,
    updateSky(nowMs) {
      if (nowMs - lastSkyRenderMs < 200) return;
      lastSkyRenderMs = nowMs;
      windowRig.animatedSky.render(currentPhase, nowMs * 0.001);
    },
    setTimePhase(phase) {
      currentPhase = phase;
      windowRig.animatedSky.render(phase, performance.now() * 0.001);

      if (phase === "night") {
        windowRig.beamMat.color.setHex(0x7888ff);
        windowRig.beamMat.opacity = 0.16;
        windowRig.floorPoolMat.color.setHex(0x7888ff);
        windowRig.floorPoolMat.opacity = 0.12;
        windowFill.color.setHex(0x8a96ff);
        windowFill.intensity = 0.45;
        ceilingLight.intensity = 2.4;
        ceilingBulbMat.color.setHex(0xffe2b0);
        ceilingHaloMat.opacity = 0.55;
      } else if (phase === "evening") {
        windowRig.beamMat.color.setHex(0xffb578);
        windowRig.beamMat.opacity = 0.28;
        windowRig.floorPoolMat.color.setHex(0xffb578);
        windowRig.floorPoolMat.opacity = 0.22;
        windowFill.color.setHex(0xffb885);
        windowFill.intensity = 0.85;
        ceilingLight.intensity = 1.25;
        ceilingBulbMat.color.setHex(0xffd7a1);
        ceilingHaloMat.opacity = 0.35;
      } else if (phase === "morning") {
        windowRig.beamMat.color.setHex(0xfff2d4);
        windowRig.beamMat.opacity = 0.24;
        windowRig.floorPoolMat.color.setHex(0xfff2d4);
        windowRig.floorPoolMat.opacity = 0.18;
        windowFill.color.setHex(0xfff1d6);
        windowFill.intensity = 0.9;
        ceilingLight.intensity = 0;
        ceilingBulbMat.color.setHex(0x8c8499);
        ceilingHaloMat.opacity = 0;
      } else {
        windowRig.beamMat.color.setHex(0xe8f3ff);
        windowRig.beamMat.opacity = 0.22;
        windowRig.floorPoolMat.color.setHex(0xe8f3ff);
        windowRig.floorPoolMat.opacity = 0.16;
        windowFill.color.setHex(0xe8f3ff);
        windowFill.intensity = 0.9;
        ceilingLight.intensity = 0;
        ceilingBulbMat.color.setHex(0x8c8499);
        ceilingHaloMat.opacity = 0;
      }
    }
  };
}

function refinePbrMaterials(root, tintHex, overrideColor = false) {
  const tint = tintHex ? new THREE.Color(tintHex) : null;
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of materials) {
      if (overrideColor && tint) {
        mat.map = null;
        mat.color?.copy(tint);
        if (typeof mat.roughness === "number") mat.roughness = 0.92;
      } else if (tint && mat.color) {
        mat.color.lerp(tint, 0.25);
      }
      mat.needsUpdate = true;
    }
  });
}

function placeModel(group, root, { targetHeight, position, rotationY = 0, rotationX = 0, rotationZ = 0, floorY = 0, tint, overrideColor = false }) {
  const toRemove = [];
  root.traverse((obj) => {
    if (obj.isLight || obj.isCamera) toRemove.push(obj);
  });
  for (const obj of toRemove) obj.parent?.remove(obj);

  refinePbrMaterials(root, tint, overrideColor);

  root.rotation.set(rotationX, rotationY, rotationZ);
  root.updateMatrixWorld(true);
  const initialBox = new THREE.Box3().setFromObject(root);
  const size = initialBox.getSize(new THREE.Vector3());
  if (targetHeight && size.y > 0.0001) {
    const scale = targetHeight / size.y;
    root.scale.multiplyScalar(scale);
    root.updateMatrixWorld(true);
  }

  const finalBox = new THREE.Box3().setFromObject(root);
  const center = finalBox.getCenter(new THREE.Vector3());
  root.position.x += position[0] - center.x;
  root.position.z += position[2] - center.z;
  root.position.y += (floorY ?? position[1]) - finalBox.min.y;
  group.add(root);
}

function freezeRoom(group) {
  group.traverse((object) => {
    if (!object.isObject3D) return;
    object.updateMatrix();
    object.matrixAutoUpdate = false;
    if (object.isMesh) {
      object.castShadow = !object.userData.noCastShadow;
      object.receiveShadow = !object.userData.noReceiveShadow;
      object.frustumCulled = true;
    }
  });
}

async function loadProp(loader, url) {
  const gltf = await loader.loadAsync(url);
  return gltf.scene;
}

export async function loadRoom(scene) {
  const draco = new DRACOLoader();
  draco.setDecoderPath({
    js: "./draco/draco_wasm_wrapper.js",
    wasm: "./draco/draco_decoder.wasm"
  });
  draco.preload();
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);

  const group = new THREE.Group();
  group.name = "LunaRealisticRoom";
  const roomControls = createRoomShell(group);
  scene.add(group);

  const props = [
    { url: "./models/furniture/WoodenTable_02/WoodenTable_02.gltf", targetHeight: 0.74, position: [1.35, 0, 0.55], rotationY: 0, floorY: 0 },
    { url: "./models/furniture/modern_arm_chair_01/modern_arm_chair_01.gltf", targetHeight: 0.86, position: [1.38, 0, 1.35], rotationY: -Math.PI * 0.68, floorY: 0, tint: 0xb79ee0 },
    { url: "./models/furniture/Shelf_01/Shelf_01.gltf", targetHeight: 1.5, position: [1.35, 0, 0.28], rotationY: 0, floorY: 0 },
    { url: "./models/furniture/potted_plant_02/potted_plant_02.gltf", targetHeight: 0.82, position: [-2.18, 0, 0.45], rotationY: 0.4, floorY: 0 },
    { url: "./models/furniture/rug.glb", targetHeight: 0.02, position: [0.0, 0, 1.92], rotationY: 0, floorY: 0.004, tint: 0x8d72c4, overrideColor: true },
    { url: "./models/furniture/guitar.glb", targetHeight: 1.04, position: [2.05, 0, 0.65], rotationY: -0.55, rotationX: -0.14, floorY: 0 }
  ];

  try {
    const results = await Promise.allSettled(props.map((item) => loadProp(loader, item.url)));
    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        placeModel(group, result.value, props[index]);
      } else {
        console.warn(`Luna could not load prop ${props[index].url}:`, result.reason);
      }
    });
    freezeRoom(group);
    return {
      group,
      fallback: false,
      setTimePhase: roomControls.setTimePhase,
      updateSky: roomControls.updateSky,
      updateClock: (date) => roomControls.wallClock.update(date)
    };
  } catch (error) {
    console.warn("Luna could not load room furniture; using the realistic room shell.", error);
    freezeRoom(group);
    return {
      group,
      fallback: true,
      setTimePhase: roomControls.setTimePhase,
      updateSky: roomControls.updateSky,
      updateClock: (date) => roomControls.wallClock.update(date)
    };
  } finally {
    draco.dispose();
  }
}
