import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";

export async function loadLunaVrm(scene, onProgress = () => {}) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  const gltf = await loader.loadAsync("./models/luna.vrm", (event) => {
    if (event.total) onProgress(Math.round((event.loaded / event.total) * 100));
  });
  const vrm = gltf.userData.vrm;
  if (!vrm) throw new Error("The local VRM file did not contain a compatible avatar.");

  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
      object.frustumCulled = false;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const mat of materials) {
        if (!mat) continue;
        for (const key of ["map", "shadeMultiplyTexture", "normalMap", "rimMultiplyTexture"]) {
          if (mat[key]) {
            mat[key].anisotropy = 8;
            mat[key].minFilter = THREE.LinearMipmapLinearFilter;
            mat[key].magFilter = THREE.LinearFilter;
            mat[key].needsUpdate = true;
          }
        }
      }
    }
  });
  vrm.scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(vrm.scene);
  vrm.scene.position.y -= bounds.min.y;
  vrm.scene.position.z = 2;
  scene.add(vrm.scene);

  const contactShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.36, 24),
    new THREE.MeshBasicMaterial({ color: 0x120d1f, transparent: true, opacity: 0.14, depthWrite: false })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.012;
  contactShadow.position.z = 2;
  scene.add(contactShadow);
  return { vrm, loader, contactShadow };
}
