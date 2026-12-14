import * as THREE from "three";
import { createAnimationController } from "./animationController.js";
import { createEmotionController } from "./emotionController.js";
import { createOutfitManager } from "./outfitManager.js";
import { loadRoom } from "./roomLoader.js";
import { createScene, getTimePhase } from "./sceneSetup.js";
import { loadLunaVrm } from "./vrmLoader.js";

const desired = {
  mood: "Relax",
  emotion: "neutral",
  intensity: 0.65,
  lighting: "sync",
  theme: "dark",
  fps: 30,
  framing: "full",
  quality: "high",
  shadows: true,
  lite: false,
  enabled: true,
  parts: { body: true, hair: true, dress: true },
  colors: {}
};

let runtime = null;
let frameHandle = 0;
let clockInterval = 0;
let displayedAnimation = "";
let lastSyncedPhase = "";
const lookTarget = new THREE.Object3D();

function updateLiveClock() {
  const now = new Date();
  const phase = getTimePhase(now);
  runtime?.room?.updateClock?.(now);

  if (desired.lighting === "sync" && phase !== lastSyncedPhase) {
    lastSyncedPhase = phase;
    applyDesiredSettings();
  }
}

function updateStatus(message, ready = false) {
  const label = document.getElementById("avatar-status");
  const dot = document.querySelector(".stage-status-dot");
  if (label) label.textContent = message;
  if (dot) dot.classList.toggle("is-ready", ready);
}

function applyDesiredSettings() {
  const stage = document.querySelector("#avatar-stage");
  stage?.setAttribute("data-lite", String(desired.lite));
  stage?.setAttribute("data-lighting", desired.lighting);
  if (!runtime) return;
  const phase = runtime.world.setLighting(desired.lighting, desired.theme);
  runtime.room?.setTimePhase?.(phase);
  runtime.world.setFpsCap(desired.fps);
  runtime.world.setFraming(desired.framing);
  runtime.world.setQuality(desired.quality);
  runtime.world.setShadowsEnabled(desired.shadows);
  if (runtime.room) runtime.room.group.visible = !desired.lite;
  if (runtime.outfit) {
    for (const [part, visible] of Object.entries(desired.parts)) runtime.outfit.togglePartVisibility(part, visible);
    for (const [part, color] of Object.entries(desired.colors)) runtime.outfit.setOutfitColor(part, color);
  }
}

function startRenderLoop() {
  let previousTime = performance.now();
  let lastFrameTime = 0;
  const render = (now) => {
    if (!runtime?.world || !desired.enabled) {
      previousTime = now;
      frameHandle = 0;
      return;
    }
    frameHandle = requestAnimationFrame(render);
    const interval = 1000 / runtime.world.getFpsCap();
    if (now - lastFrameTime < interval) return;
    const delta = Math.min(Math.max((now - previousTime) / 1000, 0), 0.05);
    previousTime = now;
    lastFrameTime = now;
    if (runtime.animations) runtime.animations.update(delta);
    const currentAnimation = runtime.animations?.getCurrentAnimation();
    if (currentAnimation && currentAnimation !== displayedAnimation) {
      displayedAnimation = currentAnimation;
      const label = document.getElementById("anime-emotion");
      if (label) label.textContent = currentAnimation.toUpperCase();
    }
    if (runtime.emotions) runtime.emotions.update(delta);
    if (runtime.vrm?.lookAt) {
      lookTarget.position.copy(runtime.world.camera.position);
      lookTarget.position.y += 0.12;
      runtime.vrm.lookAt.target = lookTarget;
    }
    if (runtime.vrm?.springBoneManager?.joints) {
      const t = now * 0.0012;
      const swayX = Math.sin(t) * 0.035;
      const swayZ = Math.cos(t * 0.7) * 0.025;
      for (const joint of runtime.vrm.springBoneManager.joints) {
        if (joint.settings?.gravityDir) {
          joint.settings.gravityDir.set(swayX, -1, swayZ).normalize();
        }
      }
    }
    if (runtime.room?.updateSky) runtime.room.updateSky(now);
    if (runtime.vrm) runtime.vrm.update(delta);
    runtime.world.render();
  };
  if (!frameHandle) frameHandle = requestAnimationFrame(render);
}

export async function initializeAnimeCompanion() {
  const canvas = document.getElementById("anime-canvas");
  if (!canvas) return null;

  try {
    const world = createScene(canvas);
    runtime = { world, room: null, vrm: null, animations: null, emotions: null, outfit: null };
    world.scene.add(lookTarget);
    applyDesiredSettings();
    startRenderLoop();

    const room = await loadRoom(world.scene);
    runtime.room = room;
    applyDesiredSettings();
    updateLiveClock();
    if (!clockInterval) clockInterval = setInterval(updateLiveClock, 1000);
    updateStatus("Loading Luna's avatar…");

    const loadedVrm = await loadLunaVrm(world.scene, (percent) => {
      updateStatus(`Loading Luna's avatar · ${percent}%`);
    });
    runtime.vrm = loadedVrm.vrm;
    runtime.outfit = createOutfitManager(loadedVrm.vrm);
    runtime.emotions = createEmotionController(loadedVrm.vrm);
    runtime.animations = await createAnimationController(loadedVrm.vrm);
    applyDesiredSettings();
    runtime.emotions.setEmotion(desired.emotion, desired.intensity);
    runtime.animations.play(desired.mood);
    updateStatus(room.fallback ? "Luna is here · cozy room fallback" : "Luna is here · running offline", true);
    return animeAvatar;
  } catch (error) {
    console.error("Luna's 3D companion could not initialize.", error);
    updateStatus("3D unavailable · chat still works");
    return null;
  }
}

export const animeAvatar = {
  setMood(name, options = {}) {
    desired.mood = name;
    if (runtime?.animations) {
      runtime.animations.play(name, { loop: options.loop, fade: options.fade ?? 0.35 });
    }
    const label = document.getElementById("anime-emotion");
    if (label) label.textContent = String(name).toUpperCase();
  },
  setEmotion(name, intensity = 0.65) {
    desired.emotion = name;
    desired.intensity = intensity;
    runtime?.emotions?.setEmotion(name, intensity);
  },
  speakLipSync(activeOrAmplitude) {
    runtime?.emotions?.speakLipSync(activeOrAmplitude);
  },
  setTheme(theme) {
    desired.theme = theme === "light" ? "light" : "dark";
    applyDesiredSettings();
  },
  setLighting(mode) {
    desired.lighting = mode;
    applyDesiredSettings();
  },
  setFpsCap(value) {
    desired.fps = value === 60 ? 60 : 30;
    applyDesiredSettings();
  },
  setFraming(value) {
    desired.framing = value === "waist" ? "waist" : "full";
    applyDesiredSettings();
  },
  setQuality(value) {
    desired.quality = ["low", "medium", "high"].includes(value) ? value : "high";
    applyDesiredSettings();
  },
  setShadowsEnabled(enabled) {
    desired.shadows = Boolean(enabled);
    applyDesiredSettings();
  },
  setLiteMode(enabled) {
    desired.lite = Boolean(enabled);
    applyDesiredSettings();
  },
  setEnabled(enabled) {
    desired.enabled = Boolean(enabled);
    if (!desired.enabled && frameHandle) {
      cancelAnimationFrame(frameHandle);
      frameHandle = 0;
    } else if (desired.enabled) {
      startRenderLoop();
    }
  },
  togglePartVisibility(category, visible) {
    desired.parts[category] = Boolean(visible);
    runtime?.outfit?.togglePartVisibility(category, visible);
  },
  setOutfitColor(category, color) {
    desired.colors[category] = color;
    runtime?.outfit?.setOutfitColor(category, color);
  },
  listMeshParts() {
    return runtime?.outfit?.listMeshParts() || { body: [], face: [], hair: [], dress: [] };
  },
  getAvailableAnimations() {
    return runtime?.animations?.getAvailableAnimations() || [];
  },
  async attachCustomGarment(localGlbUrl) {
    if (!runtime?.outfit) throw new Error("Luna's avatar is not ready yet.");
    return runtime.outfit.attachCustomGarment(localGlbUrl);
  },
  dispose() {
    if (frameHandle) cancelAnimationFrame(frameHandle);
    if (clockInterval) {
      clearInterval(clockInterval);
      clockInterval = 0;
    }
    runtime?.animations?.dispose();
    runtime?.world?.dispose();
    runtime = null;
  }
};
