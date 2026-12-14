"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const THREE = require("three");

const animationData = JSON.parse(fs.readFileSync(
  path.join(__dirname, "../luna-fixed/src/avatar/animationData.json"),
  "utf8"
));

test("all reference animation tracks have valid keyframes and no mouth or jaw movement", () => {
  assert.deepEqual(Object.keys(animationData), [
    "Thinking", "Goodbye", "Clapping", "Jump", "Blush",
    "Sad", "Angry", "Surprised", "LookAround", "Sleepy"
  ]);

  for (const [name, animation] of Object.entries(animationData)) {
    assert.equal(animation.faceExpressions.mouthEnabled, false, name);
    assert.deepEqual(animation.faceExpressions.visemes, [], name);
    for (const track of animation.tracks) {
      assert.doesNotMatch(track.name, /mouth|jaw/i, `${name}/${track.name}`);
      const stride = track.type === "vector" ? 3 : 4;
      assert.equal(track.values.length, track.times.length * stride, `${name}/${track.name}`);
      assert.ok(track.times.every((time, index) => index === 0 || time > track.times[index - 1]));
    }
  }
});

test("reference poses animate normalized bones and honor looping and one-shot metadata", async () => {
  const { createAnimationController } = await import("../luna-fixed/src/avatar/animationController.js");
  const scene = new THREE.Group();
  const boneNames = new Set(
    Object.values(animationData).flatMap((animation) =>
      animation.tracks.map((track) => track.name.split(".")[0])
    )
  );
  const bones = new Map();
  for (const name of boneNames) {
    const bone = new THREE.Bone();
    bone.name = name;
    scene.add(bone);
    bones.set(name, bone);
  }

  const vrm = {
    scene,
    humanoid: { getNormalizedBoneNode: (name) => bones.get(name) || null }
  };
  const controller = await createAnimationController(vrm);
  const advance = (seconds) => {
    const steps = Math.ceil(seconds / 0.05);
    for (let index = 0; index < steps; index += 1) controller.update(0.05);
  };

  try {
    controller.play("Jump", { fade: 0 });
    advance(0.75);
    assert.ok(Math.abs(bones.get("hips").position.y - 1.24) < 0.002);

    for (const [name, animation] of Object.entries(animationData)) {
      controller.play(name, { fade: 0 });
      advance(animation.duration + 0.1);
      assert.equal(controller.getCurrentAnimation(), animation.loop ? name : "Relax", name);
    }
  } finally {
    controller.dispose();
  }
});
