import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export function getTimePhase(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 20) return "evening";
  return "night";
}

const lightingPresets = {
  morning: {
    ambient: 0xdff2ff, ground: 0x7c6a5c, ambientPower: 0.78,
    key: 0xfff3de, keyPower: 1.32, keyPos: [-1.1, 3.4, 2.5],
    rim: 0xa8d8ff, rimPower: 0.55, stageTag: "daylight"
  },
  afternoon: {
    ambient: 0xe6f2ff, ground: 0x8a796b, ambientPower: 0.8,
    key: 0xffffff, keyPower: 1.35, keyPos: [-1.3, 3.8, 2.7],
    rim: 0xc2d9ff, rimPower: 0.52, stageTag: "daylight"
  },
  evening: {
    ambient: 0xf2b594, ground: 0x452d4e, ambientPower: 0.76,
    key: 0xffa469, keyPower: 1.25, keyPos: [-1.6, 2.9, 2.2],
    rim: 0xc884ff, rimPower: 0.75, stageTag: "sunset"
  },
  night: {
    ambient: 0x7e76a8, ground: 0x1d172e, ambientPower: 0.6,
    key: 0x9aa8ff, keyPower: 0.78, keyPos: [-0.8, 3.3, 2.2],
    rim: 0xffcfa0, rimPower: 0.75, stageTag: "night"
  }
};

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "default"
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.42;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  const ambient = new THREE.HemisphereLight(0xc7bfff, 0x3b2f45, 0.85);
  const keyLight = new THREE.DirectionalLight(0xfff1e0, 1.45);
  const rimLight = new THREE.DirectionalLight(0xb298ff, 0.9);
  keyLight.position.set(-1.3, 3.6, 2.6);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.radius = 2.5;
  Object.assign(keyLight.shadow.camera, {
    left: -2.6,
    right: 2.6,
    top: 2.6,
    bottom: -2.6,
    near: 0.4,
    far: 10
  });
  keyLight.shadow.bias = -0.00025;
  keyLight.shadow.normalBias = 0.015;
  rimLight.position.set(2.8, 2.5, -2.0);
  const portraitFill = new THREE.PointLight(0xfff6f0, 0.42, 3.5, 1.5);
  portraitFill.position.set(0.15, 1.48, 3.35);
  scene.add(ambient, keyLight, rimLight, portraitFill);

  const controls = new OrbitControls(camera, canvas);
  controls.enabled = false;
  controls.enableRotate = false;
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.target.set(-0.02, 1.15, 2);
  camera.position.set(-0.12, 1.32, 4.95);
  controls.update();

  let fpsCap = 30;
  let framing = "full";
  let theme = "dark";
  let lightingMode = "sync";
  let resolvedPhase = getTimePhase();
  let qualityPreset = "high";
  let shadowsEnabled = true;
  let lastWidth = 0;
  let lastHeight = 0;

  function applyFraming() {
    const portrait = canvas.parentElement.clientWidth < 768;
    const distance = framing === "waist" ? 2.45 : portrait ? 3.2 : 2.95;
    const targetY = framing === "waist" ? 1.34 : 1.15;
    controls.target.set(portrait ? 0 : -0.02, targetY, 2);
    camera.position.set(portrait ? 0 : -0.12, targetY + 0.17, 2 + distance);
    camera.updateProjectionMatrix();
    controls.update();
  }

  function resize() {
    const bounds = canvas.parentElement.getBoundingClientRect();
    const width = Math.round(bounds.width);
    const height = Math.round(bounds.height);
    if (!width || !height || (width === lastWidth && height === lastHeight)) return;
    lastWidth = width;
    lastHeight = height;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    applyFraming();
  }

  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  observer?.observe(canvas.parentElement);
  window.addEventListener("resize", resize, { passive: true });
  resize();

  function setLighting(mode = "sync", nextTheme = theme) {
    lightingMode = mode;
    theme = nextTheme;
    let phase;
    if (mode === "sync") {
      phase = getTimePhase();
    } else if (mode === "daylight") {
      phase = "afternoon";
    } else if (mode === "sunset") {
      phase = "evening";
    } else if (mode === "night") {
      phase = "night";
    } else {
      phase = getTimePhase();
    }
    resolvedPhase = phase;
    const preset = lightingPresets[phase] || lightingPresets.night;
    ambient.color.setHex(preset.ambient);
    ambient.groundColor.setHex(preset.ground);
    ambient.intensity = preset.ambientPower;
    keyLight.color.setHex(preset.key);
    keyLight.intensity = preset.keyPower;
    keyLight.position.set(...preset.keyPos);
    rimLight.color.setHex(preset.rim);
    rimLight.intensity = preset.rimPower;
    if (canvas.parentElement) {
      canvas.parentElement.dataset.lighting = preset.stageTag;
    }
    const envBase = phase === "night" ? 0.22 : phase === "evening" ? 0.34 : 0.48;
    scene.environmentIntensity = qualityPreset === "low" ? envBase * 0.6 : envBase;
    return phase;
  }

  function setQuality(preset = "high") {
    qualityPreset = ["low", "medium", "high"].includes(preset) ? preset : "high";
    const ratio = qualityPreset === "low" ? 0.75 : qualityPreset === "medium" ? 1.0 : Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(ratio);
    if (lastWidth && lastHeight) renderer.setSize(lastWidth, lastHeight, false);
    setLighting(lightingMode, theme);
  }

  function setShadowsEnabled(enabled) {
    shadowsEnabled = Boolean(enabled);
    renderer.shadowMap.enabled = shadowsEnabled;
    keyLight.castShadow = shadowsEnabled;
    renderer.shadowMap.needsUpdate = true;
  }

  return {
    renderer,
    scene,
    camera,
    controls,
    getFpsCap: () => fpsCap,
    setFpsCap(value) { fpsCap = value === 60 ? 60 : 30; },
    setFraming(value) { framing = value === "waist" ? "waist" : "full"; applyFraming(); },
    setQuality,
    setShadowsEnabled,
    setLighting,
    getResolvedPhase: () => resolvedPhase,
    setTheme(value) { setLighting(lightingMode, value); },
    render() {
      controls.update();
      renderer.render(scene, camera);
    },
    dispose() {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      envTarget.dispose();
      controls.dispose();
      renderer.dispose();
    }
  };
}
