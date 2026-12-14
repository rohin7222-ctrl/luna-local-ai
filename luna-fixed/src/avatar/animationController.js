import * as THREE from "three";
import referenceAnimations from "./animationData.json" with { type: "json" };

export const animationNames = ["Relax", ...Object.keys(referenceAnimations)];

const idleTracks = [
  {
    bone: "hips",
    type: "position",
    times: [0, 2.5, 5, 7.5, 10],
    values: [[0, 0.95, 0], [0.003, 0.954, 0.002], [0, 0.95, 0], [-0.003, 0.954, -0.002], [0, 0.95, 0]]
  },
  {
    bone: "spine",
    type: "quaternion",
    times: [0, 2.5, 5, 7.5, 10],
    values: [[0, 0, 0, 1], [-0.01, 0, 0.004, 0.9999], [0, 0, 0, 1], [-0.01, 0, -0.004, 0.9999], [0, 0, 0, 1]]
  },
  {
    bone: "chest",
    type: "quaternion",
    times: [0, 2.5, 5, 7.5, 10],
    values: [[0, 0, 0, 1], [-0.022, 0, 0, 0.9998], [0, 0, 0, 1], [-0.022, 0, 0, 0.9998], [0, 0, 0, 1]]
  },
  {
    bone: "neck",
    type: "quaternion",
    times: [0, 3, 5, 8, 10],
    values: [[0, 0, 0, 1], [0.008, 0.012, 0.005, 0.9999], [0, 0, 0, 1], [0.008, -0.012, -0.005, 0.9999], [0, 0, 0, 1]]
  },
  {
    bone: "head",
    type: "quaternion",
    times: [0, 3, 5, 8, 10],
    values: [[0, 0, 0, 1], [0.012, 0.024, 0.01, 0.9996], [0, 0, 0, 1], [0.01, -0.022, -0.008, 0.9997], [0, 0, 0, 1]]
  },
  {
    bone: "leftUpperArm",
    type: "quaternion",
    times: [0, 2.5, 5, 7.5, 10],
    values: [[0.02, 0, -0.56, 0.8282], [0.02, 0, -0.545, 0.8382], [0.02, 0, -0.56, 0.8282], [0.02, 0, -0.545, 0.8382], [0.02, 0, -0.56, 0.8282]]
  },
  {
    bone: "leftLowerArm",
    type: "quaternion",
    times: [0, 5, 10],
    values: [[0, 0.087, 0, 0.9962], [0, 0.105, 0, 0.9945], [0, 0.087, 0, 0.9962]]
  },
  {
    bone: "rightUpperArm",
    type: "quaternion",
    times: [0, 2.5, 5, 7.5, 10],
    values: [[0.02, 0, 0.56, 0.8282], [0.02, 0, 0.545, 0.8382], [0.02, 0, 0.56, 0.8282], [0.02, 0, 0.545, 0.8382], [0.02, 0, 0.56, 0.8282]]
  },
  {
    bone: "rightLowerArm",
    type: "quaternion",
    times: [0, 5, 10],
    values: [[0, -0.087, 0, 0.9962], [0, -0.105, 0, 0.9945], [0, -0.087, 0, 0.9962]]
  },
  {
    bone: "leftUpperLeg",
    type: "quaternion",
    times: [0, 5, 10],
    values: [[-0.015, 0, -0.018, 0.9997], [-0.018, 0, -0.015, 0.9997], [-0.015, 0, -0.018, 0.9997]]
  },
  {
    bone: "leftLowerLeg",
    type: "quaternion",
    times: [0, 5, 10],
    values: [[0.03, 0, 0, 0.9995], [0.035, 0, 0, 0.9994], [0.03, 0, 0, 0.9995]]
  },
  {
    bone: "rightUpperLeg",
    type: "quaternion",
    times: [0, 5, 10],
    values: [[-0.015, 0, 0.018, 0.9997], [-0.018, 0, 0.015, 0.9997], [-0.015, 0, 0.018, 0.9997]]
  },
  {
    bone: "rightLowerLeg",
    type: "quaternion",
    times: [0, 5, 10],
    values: [[0.03, 0, 0, 0.9995], [0.035, 0, 0, 0.9994], [0.03, 0, 0, 0.9995]]
  }
];

function normalizeQuaternionValues(values) {
  const normalized = new Float32Array(values.length);
  for (let index = 0; index < values.length; index += 4) {
    const x = values[index];
    const y = values[index + 1];
    const z = values[index + 2];
    const w = values[index + 3];
    const length = Math.hypot(x, y, z, w) || 1;
    normalized[index] = x / length;
    normalized[index + 1] = y / length;
    normalized[index + 2] = z / length;
    normalized[index + 3] = w / length;
  }
  return normalized;
}

function buildRelaxAction(vrm, mixer) {
  const tracks = [];
  for (const track of idleTracks) {
    const boneNode = vrm.humanoid.getNormalizedBoneNode(track.bone);
    if (!boneNode) continue;
    const trackName = `${boneNode.uuid}.${track.type === "position" ? "position" : "quaternion"}`;
    if (track.type === "position") {
      const origin = track.values[0];
      const flat = [];
      for (const value of track.values) {
        flat.push(
          boneNode.position.x + (value[0] - origin[0]),
          boneNode.position.y + (value[1] - origin[1]),
          boneNode.position.z + (value[2] - origin[2])
        );
      }
      tracks.push(new THREE.VectorKeyframeTrack(trackName, track.times, flat));
    } else {
      const flat = track.values.flat();
      tracks.push(new THREE.QuaternionKeyframeTrack(trackName, track.times, normalizeQuaternionValues(flat)));
    }
  }
  const clip = new THREE.AnimationClip("Relax", 10, tracks);
  return mixer.clipAction(clip);
}

export async function createAnimationController(vrm) {
  const mixer = new THREE.AnimationMixer(vrm.scene);
  const actions = new Map();
  const hipsNode = vrm.humanoid.getNormalizedBoneNode("hips");
  const hipsYOffset = hipsNode && hipsNode.position.y > 0.1 ? hipsNode.position.y - 0.95 : 0;

  actions.set("Relax", buildRelaxAction(vrm, mixer));

  for (const [name, animation] of Object.entries(referenceAnimations)) {
    const tracks = [];
    for (const track of animation.tracks) {
      const [boneName, property] = track.name.split(".");
      const boneNode = vrm.humanoid.getNormalizedBoneNode(boneName);
      if (!boneNode) {
        console.warn(`Luna's ${name} animation references unavailable normalized bone "${boneName}".`);
        continue;
      }
      const trackName = `${boneNode.uuid}.${property}`;
      let keyframeTrack;
      if (track.type === "vector") {
        const values = track.name === "hips.position" && hipsYOffset !== 0
          ? track.values.map((v, i) => (i % 3 === 1 ? v + hipsYOffset : v))
          : track.values;
        keyframeTrack = new THREE.VectorKeyframeTrack(trackName, track.times, values);
      } else {
        keyframeTrack = new THREE.QuaternionKeyframeTrack(
          trackName,
          track.times,
          normalizeQuaternionValues(track.values)
        );
      }
      tracks.push(keyframeTrack);
    }
    if (tracks.length === 0) {
      throw new Error(`Luna's ${name} animation has no tracks for this avatar.`);
    }
    const clip = new THREE.AnimationClip(animation.name, animation.duration, tracks);
    actions.set(name, mixer.clipAction(clip));
  }

  let currentName = "";
  let currentAction = null;
  let idleSeconds = 0;

  function play(name, { fade = 0.45, loop } = {}) {
    const resolved = actions.has(name) ? name : "Relax";
    const next = actions.get(resolved);
    if (!next || (resolved === currentName && next === currentAction)) return;

    const shouldLoop = resolved === "Relax"
      ? true
      : (loop ?? referenceAnimations[resolved]?.loop ?? false);

    next.reset();
    next.enabled = true;
    next.setEffectiveTimeScale(1);
    next.setEffectiveWeight(1);
    next.setLoop(shouldLoop ? THREE.LoopRepeat : THREE.LoopOnce, shouldLoop ? Infinity : 1);
    next.clampWhenFinished = !shouldLoop;
    next.play();

    if (currentAction && fade > 0) {
      currentAction.enabled = true;
      currentAction.crossFadeTo(next, fade, true);
    } else {
      if (currentAction) currentAction.stop();
      if (fade > 0) next.fadeIn(fade);
    }

    currentName = resolved;
    currentAction = next;
    idleSeconds = 0;
  }

  mixer.addEventListener("finished", (event) => {
    if (event.action !== currentAction) return;
    play("Relax", { fade: 0.45 });
  });
  play("Relax", { fade: 0 });

  return {
    play,
    update(delta) {
      const dt = Math.min(delta, 0.05);
      mixer.update(dt);
      if (currentName !== "Relax") return;

      idleSeconds += dt;
      if (idleSeconds >= 120 && actions.has("Goodbye")) {
        play("Goodbye", { fade: 0.6, loop: false });
      }
    },
    getAvailableAnimations: () => [...animationNames],
    getCurrentAnimation: () => currentName,
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(vrm.scene);
    }
  };
}
