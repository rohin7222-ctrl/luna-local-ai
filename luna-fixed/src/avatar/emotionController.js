import * as THREE from "three";

const expressionNames = {
  happy: ["happy", "joy"],
  sad: ["sad", "sorrow"],
  angry: ["angry"],
  surprised: ["surprised"],
  relaxed: ["relaxed", "fun"],
  blush: ["relaxed", "fun"]
};
const vowels = ["aa", "ih", "ou", "ee", "oh"];

export function createEmotionController(vrm) {
  const manager = vrm.expressionManager;
  const weights = new Map(Object.keys(expressionNames).map((name) => [name, 0]));
  const targets = new Map(weights);
  let emotion = "neutral";
  let intensity = 0.65;
  let emotionHoldTime = 0;
  let blinkDelay = 2.5 + Math.random() * 3;
  let blinkTime = 0;
  let speechAmplitude = 0;
  let elapsed = 0;
  const mouthWeights = new Map(vowels.map((name) => [name, 0]));

  function setEmotion(nextEmotion, nextIntensity = 0.65) {
    emotion = Object.prototype.hasOwnProperty.call(expressionNames, nextEmotion) ? nextEmotion : "neutral";
    intensity = THREE.MathUtils.clamp(nextIntensity, 0, 1);
    emotionHoldTime = emotion === "neutral" ? 0 : 6;
    for (const [name] of targets) {
      if (emotion === "blush") {
        // Keep happy/relaxed moderate so VRM 1.0 eyelids stay open instead of shutting
        if (name === "happy") targets.set(name, intensity * 0.28);
        else if (name === "relaxed") targets.set(name, intensity * 0.28);
        else targets.set(name, 0);
      } else if (name === emotion) {
        const cap = (name === "happy" || name === "relaxed") ? 0.36 : 1;
        targets.set(name, Math.min(intensity, cap));
      } else {
        targets.set(name, 0);
      }
    }
  }

  function setExpression(name, value) {
    if (manager?.getExpression(name)) manager.setValue(name, THREE.MathUtils.clamp(value, 0, 1));
  }

  function speakLipSync(activeOrAmplitude) {
    speechAmplitude = typeof activeOrAmplitude === "number"
      ? THREE.MathUtils.clamp(activeOrAmplitude, 0, 1)
      : activeOrAmplitude ? 0.55 : 0;
  }

  function update(delta) {
    if (!manager) return;
    const dt = Math.min(delta, 0.05);
    elapsed += dt;
    if (emotion !== "neutral" && speechAmplitude <= 0.02) {
      emotionHoldTime -= dt;
      if (emotionHoldTime <= 0) setEmotion("neutral", 0.5);
    }
    const smoothing = Math.min(1, dt * 7);
    for (const [name, value] of weights) {
      const target = targets.get(name) || 0;
      const next = THREE.MathUtils.lerp(value, target, smoothing);
      weights.set(name, next);
      const aliases = expressionNames[name];
      const alias = aliases.find((candidate) => manager.getExpression(candidate));
      if (alias) setExpression(alias, next);
    }

    blinkDelay -= dt;
    if (blinkDelay <= 0) {
      blinkTime = 0.18;
      blinkDelay = 2.5 + Math.random() * 3;
    }
    let blink = 0;
    if (blinkTime > 0) {
      const progress = 1 - blinkTime / 0.18;
      blink = Math.sin(progress * Math.PI) * (weights.get("happy") > 0.65 ? 0.35 : 0.9);
      blinkTime = Math.max(0, blinkTime - dt);
    }
    setExpression("blink", blink);
    setExpression("blinkLeft", blink);
    setExpression("blinkRight", blink);

    const activeIndex = speechAmplitude > 0.02 ? Math.floor(elapsed * 8) % vowels.length : -1;
    for (let index = 0; index < vowels.length; index += 1) {
      const name = vowels[index];
      const target = index === activeIndex
        ? speechAmplitude * Math.sin(((elapsed * 8) % 1) * Math.PI)
        : 0;
      const next = THREE.MathUtils.lerp(mouthWeights.get(name), target, Math.min(1, dt * 12));
      mouthWeights.set(name, next);
      setExpression(name, next);
    }
  }

  return {
    setEmotion,
    speakLipSync,
    update,
    getEmotion: () => ({ emotion, intensity })
  };
}
