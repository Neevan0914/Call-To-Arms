import * as THREE from 'three';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import {
  Fn, float, vec3, uniform, positionWorld, cameraPosition, length, max, min, abs, exp, pow, dot, mix, select, fog,
} from 'three/tsl';

// Average colour of the panorama just above the horizon, looking away from the sun
// (where most of the fogged distance is seen), in linear space.
function horizonColor(img) {
  try {
    const w = 256, h = 128;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const row = ctx.getImageData(0, Math.floor(h * 0.47), w, 3).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < row.length; i += 4) { r += row[i]; g += row[i + 1]; b += row[i + 2]; n++; }
    return new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
  } catch (e) {
    return new THREE.Color(0x9fb0b4);
  }
}

// Atmosphere: painted sky panorama + image-based light, a warm sun with cascaded shadows,
// and an atmospheric fog model (distance haze + low-lying height fog that pools in the
// valleys, with sun-coloured in-scattering when you look toward the light).
export class Atmosphere {
  constructor(scene, renderer, quality, camera, { sky: skyTex = null, hdr = null, sunU = 0.5, sunEl = 26.5 } = {}) {
    this.scene = scene;
    this.camera = camera;
    const elevation = sunEl, azimuth = 128;
    this.sunU = sunU;
    const phi = THREE.MathUtils.degToRad(90 - elevation);
    const theta = THREE.MathUtils.degToRad(azimuth);
    this.sunDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    this._daySunDir = this.sunDir.clone();

    this.fogColor = new THREE.Color(0x9fb0b4);
    if (skyTex) {
      // Painted panorama (asset pack). Rotate it so its sun (+X in the image) sits at our sun.
      skyTex.mapping = THREE.EquirectangularReflectionMapping;
      skyTex.colorSpace = THREE.SRGBColorSpace;
      scene.background = skyTex;
      scene.backgroundIntensity = 1.08;
      const rotY = (sunU - 0.5) * Math.PI * 2 - Math.atan2(this.sunDir.z, this.sunDir.x);
      scene.backgroundRotation.set(0, rotY, 0);
      scene.environmentRotation.set(0, rotY, 0);
      this.fogColor.copy(horizonColor(skyTex.image)).lerp(new THREE.Color(0x9ab4cf), 0.55); // distance goes blue, not grey
      if (hdr) {
        hdr.mapping = THREE.EquirectangularReflectionMapping;
        scene.environment = hdr; // pre-filtered (PMREM) by the renderer
        scene.environmentIntensity = 0.7;
      } else {
        scene.environment = skyTex;
        scene.environmentIntensity = 0.5;
      }
    } else {
      scene.background = new THREE.Color(0x9fb0b4);
    }

    this.sun = new THREE.DirectionalLight(0xffdfb8, 4.3);
    this.sun.castShadow = true;
    this.shadowExtent = 60;
    const cam = this.sun.shadow.camera;
    cam.left = -this.shadowExtent; cam.right = this.shadowExtent;
    cam.top = this.shadowExtent; cam.bottom = -this.shadowExtent;
    cam.near = 1; cam.far = 900;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.045;
    this.quality = quality;
    this.setShadowQuality(quality);
    scene.add(this.sun);
    scene.add(this.sun.target);
    // Cascaded shadows on medium/high: crisp near the player, tree shadows far into the distance.
    this.csm = null;
    if (camera && quality !== 'low') {
      const high = quality === 'high';
      this.sun.shadow.mapSize.setScalar(high ? 2048 : 1536);
      this.sun.shadow.bias = -0.00015;
      this.sun.shadow.normalBias = 0.05;
      this.sun.shadow.radius = 2;
      this.csm = new CSMShadowNode(this.sun, { cascades: 3, maxFar: high ? 220 : 140, mode: 'practical', lightMargin: 180 });
      this.csm.fade = true;
      this.sun.shadow.shadowNode = this.csm;
    }

    this.hemi = new THREE.HemisphereLight(0xbfd6ee, 0x5e4c32, skyTex ? 0.8 : 0.7); // sky fill + warm ground bounce
    scene.add(this.hemi);

    // Fog: scene.fog stays as the tunable (colour, density) other code reads/writes;
    // the actual shading is the node below.
    scene.fog = new THREE.FogExp2(this.fogColor, 0.0031);
    this.fogU = {
      color: uniform(new THREE.Color()), density: uniform(0.0037),
      heightD: uniform(0.0012), falloff: uniform(0.13), baseH: uniform(0),
      sunDir: uniform(this.sunDir.clone()), sunCol: uniform(new THREE.Color(1.0, 0.8, 0.55)), sunAmt: uniform(0.3),
    };
    if (!new URLSearchParams(location.search).has('nofog')) scene.fogNode = this._fogNode();
    this._c = new THREE.Vector3();
    this._placeSun(new THREE.Vector3());
  }

  // fog amount (0..1) for a world position: exp2 distance haze + integrated height fog
  fogFactorAt(P) {
    const U = this.fogU;
    return Fn(() => {
      const toP = P.sub(cameraPosition);
      const dist = length(toP);
      const dd = U.density.mul(dist);
      // height fog: density falls off exponentially above baseH; integrate along the view ray
      const x = U.falloff.mul(toP.y);
      const ratio = select(abs(x).greaterThan(1e-3), float(1).sub(exp(x.negate())).div(x), float(1).sub(x.mul(0.5)));
      const hd = U.heightD.mul(exp(U.falloff.mul(cameraPosition.y.sub(U.baseH)).negate())).mul(ratio).mul(dist);
      return float(1).sub(exp(dd.mul(dd).add(min(hd, 6.0)).negate()));
    })();
  }

  // fog colour: horizon colour, warmed by sunlight scattering when looking toward the sun
  fogColorAt(P) {
    const U = this.fogU;
    return Fn(() => {
      const toP = P.sub(cameraPosition);
      const dir = toP.div(max(length(toP), 1e-3));
      const s = max(dot(dir, U.sunDir), 0.0);
      const scatter = pow(s, 6.0).mul(0.7).add(pow(s, 32.0).mul(0.6)).mul(U.sunAmt);
      return mix(U.color, U.sunCol, min(scatter, 0.85));
    })();
  }

  _fogNode() {
    return fog(this.fogColorAt(positionWorld), this.fogFactorAt(positionWorld));
  }

  _placeSun(focus) {
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 300);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }

  // Chapter III: night under the ringed planet. Moonlight keeps the sun's direction (so
  // baked impostor lighting and shadows stay consistent); only colours and levels change.
  // the morning sky as it is now, so night and sunset can both be undone
  _saveDay() {
    const scene = this.scene;
    if (this._day || this.night) return;
    this._day = {
      bg: scene.background, bgI: scene.backgroundIntensity, bgRot: scene.backgroundRotation.clone(), envRot: scene.environmentRotation.clone(),
      env: scene.environment, envI: scene.environmentIntensity, fog: this.fogColor.clone(), fogD: scene.fog.density,
      hemi: [this.hemi.color.clone(), this.hemi.groundColor.clone(), this.hemi.intensity],
      sun: [this.sun.color.clone(), this.sun.intensity], heightD: this.fogU.heightD.value, sunAmt: this.fogU.sunAmt.value,
    };
  }

  setNight(renderer, nightTex) {
    const scene = this.scene;
    this._saveDay();
    nightTex.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = nightTex;
    scene.backgroundIntensity = 1.0;
    scene.backgroundRotation.set(0, 0, 0);
    scene.environmentRotation.set(0, 0, 0);
    scene.environment = nightTex;
    scene.environmentIntensity = 3.2;
    this.fogColor.set(0x1b2b48);
    scene.fog.color.copy(this.fogColor);
    scene.fog.density = 0.0040;
    this.fogU.heightD.value = 0.003; // moonlit ground mist
    this.fogU.sunAmt.value = 0.25;
    this.fogU.sunCol.value.set(0.36, 0.44, 0.66);
    this.hemi.color.set(0x93a8d6); this.hemi.groundColor.set(0x3a3f4c); this.hemi.intensity = 2.2;
    this.sun.color.set(0xb9ccfa); this.sun.intensity = 3.6;
    this.night = true;
  }

  // Swap the sky at runtime (Chapter IV's sunset walk): new panorama + IBL, the light moves
  // to the painted sun (azimuth `az`), with its elevation kept above `minEl` for shadows.
  setSky(renderer, { ldr, hdr, sunU, sunEl }, { az = 128, minEl = 9, sunColor = 0xffa868, sunI = 3.2, hemi = [0x9aa8c8, 0x5a3c2a, 0.85], envI = 0.95, fogD = 0.0027 } = {}) {
    const scene = this.scene;
    this._saveDay();
    const el = Math.max(minEl, sunEl);
    this.sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - el), THREE.MathUtils.degToRad(az));
    const skyDirNoClamp = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - sunEl), THREE.MathUtils.degToRad(az));
    ldr.mapping = THREE.EquirectangularReflectionMapping;
    ldr.colorSpace = THREE.SRGBColorSpace;
    const rotY = (sunU - 0.5) * Math.PI * 2 - Math.atan2(skyDirNoClamp.z, skyDirNoClamp.x);
    scene.background = ldr; scene.backgroundIntensity = 1.15;
    scene.backgroundRotation.set(0, rotY, 0); scene.environmentRotation.set(0, rotY, 0);
    if (hdr) { hdr.mapping = THREE.EquirectangularReflectionMapping; scene.environment = hdr; }
    scene.environmentIntensity = envI;
    this.fogColor.copy(horizonColor(ldr.image));
    scene.fog.color.copy(this.fogColor); scene.fog.density = fogD;
    this.fogU.sunCol.value.set(sunColor).multiplyScalar(1.2);
    this.fogU.sunAmt.value = 0.4; // the low sun lights up the haze
    this.fogU.heightD.value = 0.0014;
    this.hemi.color.set(hemi[0]); this.hemi.groundColor.set(hemi[1]); this.hemi.intensity = hemi[2];
    this.sun.color.set(sunColor); this.sun.intensity = sunI;
  }

  // morning again after the sunset sky (Chapter V): the day panorama, light and fog
  restoreDay() {
    const d = this._day, scene = this.scene;
    if (!d) return;
    this.night = true; // let setDay() restore everything it saved
    this.setDay();
    this.sunDir.copy(this._daySunDir);
    this.fogU.sunCol.value.set(1.0, 0.8, 0.55);
    this.fogU.sunAmt.value = 0.3;
    void scene;
  }

  // back to the morning sky (Chapter IV)
  setDay() {
    const d = this._day, scene = this.scene;
    if (!d || !this.night) return;
    scene.background = d.bg; scene.backgroundIntensity = d.bgI;
    scene.backgroundRotation.copy(d.bgRot); scene.environmentRotation.copy(d.envRot);
    scene.environment = d.env; scene.environmentIntensity = d.envI;
    this.fogColor.copy(d.fog); scene.fog.color.copy(d.fog); scene.fog.density = d.fogD;
    this.fogU.heightD.value = d.heightD; this.fogU.sunAmt.value = d.sunAmt;
    this.fogU.sunCol.value.set(1.0, 0.8, 0.55);
    this.hemi.color.copy(d.hemi[0]); this.hemi.groundColor.copy(d.hemi[1]); this.hemi.intensity = d.hemi[2];
    this.sun.color.copy(d.sun[0]); this.sun.intensity = d.sun[1];
    this.night = false;
  }

  setShadowQuality(q) {
    if (this.csm) return; // cascades are sized at creation
    const size = q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024;
    this.sun.shadow.mapSize.set(size, size);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    this.sun.shadow.radius = q === 'low' ? 1 : 2;
  }

  // (WebGL-era hooks: node materials get cascaded shadows automatically)
  setupMaterial() {}
  setupScene() {}

  update(camera, focus) {
    const fu = this.fogU, f = this.scene.fog;
    fu.color.value.copy(f.color);
    fu.density.value = f.density;
    fu.sunDir.value.copy(this.sunDir);
    fu.baseH.value = this.baseH ?? 0;
    if (this.csm) {
      this._placeSun(focus);
      if (this.csm.camera && (camera.fov !== this._fov || camera.aspect !== this._aspect)) {
        this._fov = camera.fov; this._aspect = camera.aspect;
        this.csm.updateFrustums();
      }
      return;
    }
    // single follow-cam shadow map with texel snapping (low quality)
    if (!this._right) {
      this._right = new THREE.Vector3();
      this._up = new THREE.Vector3();
    }
    this._right.crossVectors(new THREE.Vector3(0, 1, 0), this.sunDir).normalize();
    this._up.crossVectors(this.sunDir, this._right).normalize();
    const texel = (this.shadowExtent * 2) / this.sun.shadow.mapSize.x;
    const a = Math.round(focus.dot(this._right) / texel) * texel;
    const b = Math.round(focus.dot(this._up) / texel) * texel;
    const c = focus.dot(this.sunDir);
    this._c.copy(this._right).multiplyScalar(a).addScaledVector(this._up, b).addScaledVector(this.sunDir, c);
    this.sun.target.position.copy(this._c);
    this.sun.position.copy(this._c).addScaledVector(this.sunDir, 200);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }
}
