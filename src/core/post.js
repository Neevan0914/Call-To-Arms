import * as THREE from 'three';
import {
  Fn, If, Loop, float, int, vec2, vec3, vec4, uniform, pass, mrt, output, normalView, velocity, screenUV,
  packNormalToRGB, unpackRGBToNormal, sample, mix, smoothstep, clamp, max, min, abs, exp, pow, sqrt, cos, sin, dot, length,
  fract, step, renderOutput, perspectiveDepthToViewZ, rtt, select,
} from 'three/tsl';
import { ao as gtao } from 'three/addons/tsl/display/GTAONode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

// Post-processing on the WebGPU renderer (node graph):
//   scene pass (colour + normals + motion vectors)
//   -> ground-truth ambient occlusion (GTAO, half res, temporally filtered)
//   -> sun shafts (half-res radial march over sky pixels)
//   -> temporal anti-aliasing (TRAA: no more crawling edges on grass and branches)
//   -> cinematic depth of field (cutscenes) -> bloom -> tone mapping
//   -> grade: lens blur, chromatic fringe, split-tone, vignette, damage, eyelids, grain, fade.
// The grade uniforms keep their old names (post.u.uFade.value etc.) so story code is unchanged.

const LUMA = vec3(0.2126, 0.7152, 0.0722);
const ign = (p) => fract(float(52.9829189).mul(fract(dot(p, vec2(0.06711056, 0.00583715)))));
const hash = (p) => fract(sin(dot(p, vec2(12.9898, 78.233))).mul(43758.5453));

export class Post {
  constructor(renderer, scene, camera, quality) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.u = {
      uTime: uniform(0), uAspect: uniform(1), uRes: uniform(new THREE.Vector2(1, 1)),
      uBlur: uniform(0), uEyelid: uniform(0), uDamage: uniform(0), uDesat: uniform(0), uFade: uniform(0),
      uVignette: uniform(0.28), uGrain: uniform(0.016), uChroma: uniform(0.0004), uRedTint: uniform(0),
      uSharp: uniform(quality === 'low' ? 0.2 : 0.45),
    };
    // sun shafts (Game sets sunDir / sunColor / rayScale on this, as before)
    this.world = { sunDir: new THREE.Vector3(0, 1, 0), sunColor: new THREE.Color(1.0, 0.78, 0.5), rayScale: 1 };
    this._sunUV = uniform(new THREE.Vector2(0.5, 0.5));
    this._sunVis = uniform(0);
    this._sunCol = uniform(new THREE.Color(1, 0.78, 0.5));
    // depth of field (CameraRig drives these)
    this.dof = { uDOF: uniform(0), uFocus: uniform(10), uAperture: uniform(0.9) };
    this.aoStrength = uniform(0.9);
    this.pipeline = new THREE.RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    this.offscreen = new URLSearchParams(location.search).has('offscreen');
    this._v = new THREE.Vector3();
    this._f = new THREE.Vector3();
    this.build(quality);
    const size = renderer.getSize(new THREE.Vector2());
    this.setSize(size.x, size.y);
  }

  build(quality) {
    this.quality = quality;
    const low = quality === 'low';
    const { scene, camera, u } = this;
    const dbg = this.dbg || new URLSearchParams(location.search);
    if (this._aoNode) this._aoNode.dispose();
    if (this._scenePass) this._scenePass.dispose();
    const scenePass = (this._scenePass = pass(scene, camera));
    scenePass.setMRT(mrt({ output, normal: packNormalToRGB(normalView), velocity }));
    scenePass.getTexture('normal').type = THREE.UnsignedByteType;
    const colorTex = scenePass.getTextureNode('output');
    const depthTex = scenePass.getTextureNode('depth');
    const velTex = scenePass.getTextureNode('velocity');
    const normalTex = scenePass.getTextureNode('normal');
    const near = scenePass._cameraNear, far = scenePass._cameraFar;
    const viewZAt = (uv) => perspectiveDepthToViewZ(depthTex.sample(uv).x, near, far).negate();

    // --- ambient occlusion ---
    let aoTex = null;
    if (!low && !dbg.has('noao')) {
      const sceneNormal = sample((uv) => unpackRGBToNormal(normalTex.sample(uv)));
      const aoNode = (this._aoNode = gtao(depthTex, sceneNormal, camera));
      aoNode.resolutionScale = 0.5;
      aoNode.useTemporalFiltering = true;
      aoNode.radius.value = 0.9;
      aoNode.thickness.value = 1.2;
      aoNode.distanceExponent.value = 1.2;
      aoNode.scale.value = 1.0;
      aoNode.samples.value = 12;
      aoTex = aoNode.getTextureNode();
    } else this._aoNode = null;

    // --- sun shafts: light from sky pixels smeared toward the viewer, half res ---
    let raysTex = null;
    if (!low && !dbg.has('norays')) {
      const sunUV = this._sunUV, sunVis = this._sunVis, aspect = u.uAspect;
      const rays = Fn(() => {
        const uv0 = screenUV;
        const n = ign(uv0.mul(u.uRes).mul(0.5).add(fract(u.uTime.mul(7.31)).mul(57.0)));
        const R = 32;
        const delta = sunUV.sub(uv0).div(R).mul(0.85);
        const uv = uv0.add(delta.mul(n)).toVar();
        const acc = float(0).toVar(), tot = float(0).toVar(), w = float(1).toVar();
        If(sunVis.greaterThan(0.001), () => {
          Loop(R, () => {
            uv.addAssign(delta);
            const inside = step(0.0, uv.x).mul(step(uv.x, 1.0)).mul(step(0.0, uv.y)).mul(step(uv.y, 1.0));
            const ds = uv.sub(sunUV).mul(vec2(aspect, 1));
            const sky = step(0.99999, depthTex.sample(clamp(uv, 0.0, 1.0)).x);
            acc.addAssign(sky.mul(exp(dot(ds, ds).mul(-9.0))).mul(w).mul(inside));
            tot.addAssign(w.mul(inside));
            w.mulAssign(0.965);
          });
        });
        const r = select(tot.greaterThan(0), acc.div(tot), float(0));
        const selfSky = step(0.99999, depthTex.sample(uv0).x);
        return vec4(r.mul(sunVis).mul(float(1).sub(selfSky.mul(0.75))), 0, 0, 1);
      })();
      raysTex = rtt(rays, null, null, { resolutionScale: 0.5 });
    }

    // --- composite: AO on the lit scene, add the shafts ---
    const aoStrength = this.aoStrength, sunCol = this._sunCol;
    const composite = Fn(() => {
      const col = colorTex.sample(screenUV).rgb.toVar();
      if (aoTex) {
        const a = aoTex.sample(screenUV).r;
        col.mulAssign(mix(float(1), a, aoStrength));
      }
      if (raysTex) {
        // small blur on the half-res shafts
        const px = vec2(1.5).div(u.uRes.mul(0.5));
        const r = raysTex.sample(screenUV).r.mul(0.4)
          .add(raysTex.sample(screenUV.add(px.mul(vec2(1, 1)))).r.mul(0.15))
          .add(raysTex.sample(screenUV.add(px.mul(vec2(-1, 1)))).r.mul(0.15))
          .add(raysTex.sample(screenUV.add(px.mul(vec2(1, -1)))).r.mul(0.15))
          .add(raysTex.sample(screenUV.add(px.mul(vec2(-1, -1)))).r.mul(0.15));
        col.addAssign(sunCol.mul(r));
      }
      return vec4(col, 1);
    })();

    // --- temporal anti-aliasing ---
    const aa = (this._traa = traa(composite, depthTex, velTex, camera));
    const aaTex = aa.getTextureNode();

    // --- depth of field (cutscenes): golden-angle gather, the sky stays sharp ---
    const { uDOF, uFocus, uAperture } = this.dof;
    const dofNode = Fn(() => {
      const col = aaTex.sample(screenUV).rgb.toVar();
      const d = depthTex.sample(screenUV).x;
      If(uDOF.greaterThan(0.001).and(d.lessThan(0.99999)), () => {
        const z = viewZAt(screenUV);
        const coc = (zz) => clamp(abs(zz.sub(uFocus)).div(max(zz, 0.1)).mul(uAperture), 0.0, 1.0).mul(uDOF);
        const c0 = coc(z);
        If(c0.greaterThan(0.02), () => {
          const acc = col.toVar(), wsum = float(1).toVar();
          const rad = c0.mul(9.0);
          Loop({ start: int(1), end: int(28) }, ({ i }) => {
            const fi = float(i);
            const r = sqrt(fi.div(28.0)).mul(rad);
            const a = fi.mul(2.39996323);
            const uv = screenUV.add(vec2(cos(a), sin(a)).mul(r).div(u.uRes));
            const sz = viewZAt(uv);
            const w = select(sz.lessThan(z), clamp(coc(sz).mul(9.0).div(max(r, 0.5)), 0.0, 1.0), float(1));
            acc.addAssign(aaTex.sample(uv).rgb.mul(w));
            wsum.addAssign(w);
          });
          col.assign(acc.div(wsum));
        });
      });
      return vec4(col, 1);
    })();

    // --- bloom ---
    let hdr = dofNode;
    if (!low && !dbg.has('nobloom')) {
      const b = (this._bloom = bloom(dofNode, 0.2, 0.6, 1.0));
      hdr = dofNode.add(b);
    }

    // --- tone mapping + sRGB, then the grade ---
    const ldr = rtt(renderOutput(hdr, this.renderer.toneMapping, THREE.SRGBColorSpace));
    const grade = Fn(() => {
      const uv = screenUV;
      const c = uv.sub(0.5);
      const r = length(c.mul(vec2(u.uAspect, 1)));
      const col = vec3(0).toVar();
      If(u.uBlur.greaterThan(0.002), () => {
        Loop(16, ({ i }) => {
          const a = float(i).mul(2.39996);
          const rr = sqrt(float(i).div(16.0)).mul(u.uBlur).mul(0.025);
          const o = vec2(cos(a), sin(a)).mul(rr).mul(vec2(float(1).div(u.uAspect), 1));
          col.addAssign(ldr.sample(uv.add(o)).rgb);
        });
        col.divAssign(16.0);
      }).Else(() => {
        const d = c.mul(u.uChroma.mul(r.mul(2.0).add(1.0)));
        const mid = ldr.sample(uv).rgb.toVar();
        col.assign(vec3(ldr.sample(uv.add(d)).r, mid.g, ldr.sample(uv.sub(d)).b));
        // sharpen what the temporal anti-aliasing softened, clamped to the neighbourhood so
        // bright edges never ring
        const px = vec2(1).div(u.uRes);
        const n0 = ldr.sample(uv.add(px.mul(vec2(0, 1)))).rgb.toVar(), n1 = ldr.sample(uv.sub(px.mul(vec2(0, 1)))).rgb.toVar();
        const n2 = ldr.sample(uv.add(px.mul(vec2(1, 0)))).rgb.toVar(), n3 = ldr.sample(uv.sub(px.mul(vec2(1, 0)))).rgb.toVar();
        const lo = min(mid, min(min(n0, n1), min(n2, n3))), hi = max(mid, max(max(n0, n1), max(n2, n3)));
        const soft = n0.add(n1).add(n2).add(n3).mul(0.25);
        col.addAssign(clamp(mid.add(mid.sub(soft).mul(u.uSharp)), lo.mul(0.92), hi.mul(1.06)).sub(mid));
      });
      // split toning: cool shadows, warm highlights
      const l = dot(col, LUMA);
      col.assign(mix(col, col.mul(vec3(0.93, 1.0, 1.07)), float(1).sub(smoothstep(0.0, 0.45, l)).mul(0.4)));
      col.assign(mix(col, col.mul(vec3(1.06, 1.0, 0.92)), smoothstep(0.5, 1.0, l).mul(0.28)));
      col.assign(mix(col, col.mul(col).mul(vec3(3).sub(col.mul(2))), 0.16));
      const l2 = dot(col, LUMA);
      col.assign(mix(vec3(l2), col, 1.12));
      col.assign(mix(col, vec3(l), u.uDesat));
      col.assign(mix(col, col.mul(vec3(1.25, 0.7, 0.65)), u.uRedTint));
      // vignette
      const v = smoothstep(1.15, 0.35, r);
      col.mulAssign(mix(float(1), v, u.uVignette));
      // damage edges
      const edge = smoothstep(0.35, 0.95, r);
      col.assign(mix(col, vec3(0.35, 0, 0), u.uDamage.mul(edge).mul(0.85)));
      // eyelids
      If(u.uEyelid.greaterThan(0.001), () => {
        const lidCurve = float(1).sub(pow(abs(c.x).mul(1.6), 2.0).mul(0.35));
        const openH = float(1).sub(u.uEyelid).mul(0.62).mul(lidCurve);
        const lid = smoothstep(openH, openH.add(0.08), abs(c.y));
        col.mulAssign(float(1).sub(lid));
      });
      col.addAssign(hash(uv.mul(u.uRes).add(fract(u.uTime).mul(100.0))).sub(0.5).mul(u.uGrain));
      col.mulAssign(float(1).sub(u.uFade));
      return vec4(max(col, 0.0), 1);
    })();

    this.pipeline.outputNode = grade;
    this.pipeline.needsUpdate = true;
  }

  setQuality(q) {
    if ((q === 'low') !== (this.quality === 'low')) this.build(q);
    this.quality = q;
  }

  setSize(w, h) {
    this.u.uAspect.value = w / h;
    const pr = this.renderer.getPixelRatio();
    this.u.uRes.value.set(w * pr, h * pr);
  }

  _updateSun() {
    const cam = this.camera, W = this.world;
    let vis = 0;
    cam.getWorldDirection(this._f);
    const facing = this._f.dot(W.sunDir);
    const p = this._v.copy(cam.position).addScaledVector(W.sunDir, 500).project(cam);
    if (facing > 0 && p.z < 1) {
      // screenUV has y down in WebGPU
      this._sunUV.value.set(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
      const edge = Math.max(Math.abs(p.x), Math.abs(p.y));
      vis = THREE.MathUtils.smoothstep(facing, 0.15, 0.6) * (1 - THREE.MathUtils.smoothstep(edge, 1.1, 2.2));
    }
    this._sunVis.value = vis;
    this._sunCol.value.copy(W.sunColor).multiplyScalar(0.9 * (W.rayScale ?? 1));
  }

  render(dt) {
    this.u.uTime.value += dt;
    this._updateSun();
    if (this.offscreen) {
      // test harness mode (?offscreen): render into a texture instead of the canvas
      const r = this.renderer, w = Math.round(this.u.uRes.value.x), h = Math.round(this.u.uRes.value.y);
      if (!this._offRT) this._offRT = new THREE.RenderTarget(w, h); // raw bytes: the grade already wrote sRGB
      if (this._offRT.width !== w || this._offRT.height !== h) this._offRT.setSize(w, h);
      r.setRenderTarget(this._offRT);
      this.pipeline.render();
      r.setRenderTarget(null);
      return;
    }
    this.pipeline.render();
  }

  // (test harness) read the last off-screen frame back as a JPEG data URL
  async capture() {
    const rt = this._offRT;
    if (!rt) return null;
    const w = rt.width, h = rt.height;
    const px = await this.renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    const flip = !this.renderer.backend.isWebGPUBackend;
    for (let y = 0; y < h; y++) {
      const sy = flip ? h - 1 - y : y;
      img.data.set(px.subarray(sy * w * 4, (sy + 1) * w * 4), y * w * 4);
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/jpeg', 0.88);
  }
}
