import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const matchers = {
  face: /face|eye|mouth|brow/i,
  hair: /hair/i,
  dress: /tops|bottoms|skirt|onepiece|dress|shoes|cloth|ribbon|accessory/i,
  body: /body|skin/i
};

function meshCategory(mesh) {
  const labels = [mesh.name, ...(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((material) => material?.name || "")]
    .join(" ");
  return Object.keys(matchers).find((category) => matchers[category].test(labels)) || null;
}

export function createOutfitManager(vrm) {
  const parts = { body: [], face: [], hair: [], dress: [] };
  const originalColors = new WeakMap();
  vrm.scene.traverse((object) => {
    if (!object.isMesh) return;
    const category = meshCategory(object);
    if (!category) return;
    parts[category].push(object);

    if (category === "hair" || category === "face") {
      object.castShadow = true;
      object.receiveShadow = false;
    }

    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material?.color && !originalColors.has(material)) originalColors.set(material, material.color.clone());
      if (!material) continue;

      if (category === "face") {
        if (typeof material.shadingToonyFactor === "number") material.shadingToonyFactor = 0.62;
        if (typeof material.shadingShiftFactor === "number") material.shadingShiftFactor = -0.08;
        if ("parametricRimColorFactor" in material && material.parametricRimColorFactor?.setHex) {
          material.parametricRimColorFactor.setHex(0xfff0eb);
          material.parametricRimFresnelPowerFactor = 6.0;
          material.parametricRimLiftFactor = 0.05;
          material.rimLightingMixFactor = 0.35;
        }
        material.needsUpdate = true;
      } else if (category === "hair") {
        if ("parametricRimColorFactor" in material && material.parametricRimColorFactor?.setHex) {
          material.parametricRimColorFactor.setHex(0xd6c7ff);
          material.parametricRimFresnelPowerFactor = 3.8;
          material.parametricRimLiftFactor = 0.16;
          material.rimLightingMixFactor = 0.9;
        }
        if ("matcapFactor" in material && material.matcapFactor?.setHex) {
          material.matcapFactor.setHex(0xffffff);
        }
        material.needsUpdate = true;
      } else if (category === "dress") {
        if ("parametricRimColorFactor" in material && material.parametricRimColorFactor?.setHex) {
          material.parametricRimColorFactor.setHex(0xede6ff);
          material.parametricRimFresnelPowerFactor = 4.6;
          material.parametricRimLiftFactor = 0.1;
          material.rimLightingMixFactor = 0.72;
        }
        if (typeof material.shadingToonyFactor === "number") {
          material.shadingToonyFactor = Math.min(0.85, Math.max(0.55, material.shadingToonyFactor));
        }
        material.needsUpdate = true;
      }
    }
  });

  function listMeshParts() {
    return Object.fromEntries(Object.entries(parts).map(([category, meshes]) => [
      category,
      meshes.map((mesh) => mesh.name || "(unnamed mesh)")
    ]));
  }

  function togglePartVisibility(category, visible) {
    const categories = category === "body" ? ["body", "face"] : [category];
    for (const name of categories) {
      for (const mesh of parts[name] || []) mesh.visible = Boolean(visible);
    }
  }

  function setOutfitColor(category, hexColor) {
    if (!["hair", "dress"].includes(category) || !/^#[0-9a-f]{6}$/i.test(hexColor)) return;
    const isDefault = (category === "hair" && hexColor.toLowerCase() === "#2c2632")
      || (category === "dress" && hexColor.toLowerCase() === "#9a83db");
    const materials = new Set();
    for (const mesh of parts[category]) {
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (material?.color) materials.add(material);
      }
    }
    for (const material of materials) {
      if (isDefault && originalColors.has(material)) {
        material.color.copy(originalColors.get(material));
      } else {
        material.color.set(hexColor);
      }
      material.needsUpdate = true;
    }
  }

  async function attachCustomGarment(localGlbUrl) {
    const url = new URL(localGlbUrl, window.location.href);
    if (url.origin !== window.location.origin) throw new Error("Custom garments must be loaded from this device.");
    const gltf = await new GLTFLoader().loadAsync(url.href);
    const availableBones = new Map();
    vrm.scene.traverse((object) => {
      if (object.isBone && object.name) availableBones.set(object.name, object);
    });

    gltf.scene.traverse((object) => {
      if (!object.isSkinnedMesh || !object.skeleton) return;
      const bones = object.skeleton.bones.map((bone) => availableBones.get(bone.name));
      if (bones.some((bone) => !bone)) throw new Error(`Garment skeleton does not match Luna's rig: ${object.name}`);
      object.bind(new THREE.Skeleton(bones, object.skeleton.boneInverses), object.bindMatrix.clone());
    });
    vrm.scene.add(gltf.scene);
    return gltf.scene;
  }

  return { listMeshParts, togglePartVisibility, setOutfitColor, attachCustomGarment, originalColors };
}
