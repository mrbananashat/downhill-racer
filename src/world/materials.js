import * as THREE from 'three';

/**
 * Shared uniforms that animate (e.g. wind). World.update() advances uTime.
 */
export const sharedUniforms = {
  uTime: { value: 0 },
  uSnow: { value: 0 }, // 0..1 snow cover (winter)
  uGrassTint: { value: new THREE.Vector3(1, 1, 1) }, // season colour of grass
  uWaterLevel: { value: -1e5 }, // lake surface height, for the shoreline
  uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.3) }, // towards the sun (world space)
};

/**
 * Wraps a material's onBeforeCompile so several shader tweaks can stack, and
 * gives the combination its own program cache key.
 */
function chain(material, key, fn) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    fn(shader);
  };
  material.customProgramCacheKey = () => `${prevKey}|${key}`;
  return material;
}

/**
 * Snow on upward-facing surfaces (tree tiers, rock tops, kickers). Strength is
 * scaled by the shared uSnow uniform, so it only shows in winter.
 */
export function addSnow(material, strength = 1, threshold = 0.35) {
  return chain(material, `snow${strength}:${threshold}`, (shader) => {
    shader.uniforms.uSnow = sharedUniforms.uSnow;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSnow;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float upness = dot(normalize(vNormal), upV);
          float snowAmt = smoothstep(${threshold.toFixed(2)}, ${(threshold + 0.35).toFixed(2)}, upness) * uSnow * ${strength.toFixed(2)};
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.96, 1.0), snowAmt);
        }`
      );
  });
}

/**
 * Trees: the crown sways gently in the wind (more towards the top), and
 * leaves glow a little when the sun shines through them from behind.
 */
export function addFoliage(material) {
  return chain(material, 'foliage', (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float aLeaf;')
      // The per-tree tint (season colours) only colours the leaves, not the bark.
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        #ifdef USE_INSTANCING_COLOR
          vColor.xyz = color.xyz * mix(vec3(0.85), instanceColor.xyz, aLeaf);
        #endif`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
        #else
          vec3 ip = vec3(0.0);
        #endif
        float bend = pow(max(position.y, 0.0) / 10.0, 2.0);
        float gust = sin(uTime * 0.9 + ip.x * 0.05 + ip.z * 0.04) * 0.6 + sin(uTime * 2.3 + ip.x * 0.4) * 0.25;
        transformed.x += gust * bend * 0.18;
        transformed.z += gust * bend * 0.09;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // Back-lit leaves: looking towards the sun through the canopy.
          vec3 sunV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
          vec3 viewV = normalize(vViewPosition);
          float back = pow(max(dot(viewV, -sunV), 0.0), 4.0); // viewV points at the camera
          float green = clamp(diffuseColor.g - diffuseColor.r, 0.0, 1.0) * 3.0;
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 1.1, 0.6) * back * green * 0.6;
        }`
      );
  });
}

/**
 * Terrain material: a standard PBR material whose base colour is blended in
 * the shader from grass, dirt and rock textures:
 *  - dirt near the trail (per-vertex "aTrail" mask)
 *  - rock on steep slopes (tri-planar, so cliffs don't stretch)
 *  - large-scale tint variation so tiling is not obvious
 */
export function createTerrainMaterial(tex) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.tGrass = { value: tex.grass.map };
    shader.uniforms.tDirt = { value: tex.dirt.map };
    shader.uniforms.tRock = { value: tex.rock.map };
    shader.uniforms.tMacro = { value: tex.macro };
    shader.uniforms.uSnow = sharedUniforms.uSnow;
    shader.uniforms.uGrassTint = sharedUniforms.uGrassTint;
    shader.uniforms.uWaterLevel = sharedUniforms.uWaterLevel;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aTrail;
        varying float vTrail;
        varying vec3 vWPos;
        varying vec3 vWNrm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTrail = aTrail;
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tGrass;
        uniform sampler2D tDirt;
        uniform sampler2D tRock;
        uniform sampler2D tMacro;
        uniform float uSnow;
        uniform vec3 uGrassTint;
        uniform float uWaterLevel;
        varying float vTrail;
        varying vec3 vWPos;
        varying vec3 vWNrm;`
      )
      .replace(
        '#include <map_fragment>',
        `
        vec3 nrmW = normalize(vWNrm);
        vec2 wuv = vWPos.xz;
        float macro = texture2D(tMacro, wuv * 0.0025).r;
        float macro2 = texture2D(tMacro, wuv * 0.011 + 0.3).r;

        // Grass sampled at two scales to hide repetition.
        vec3 grass = mix(texture2D(tGrass, wuv * 0.21).rgb, texture2D(tGrass, wuv * 0.043 + 0.5).rgb, 0.45);
        grass *= mix(vec3(0.78, 0.86, 0.66), vec3(1.18, 1.1, 0.86), macro);
        grass = mix(grass, grass * vec3(1.25, 1.12, 0.7), smoothstep(0.62, 0.85, macro2) * 0.6);

        grass *= uGrassTint;

        vec3 dirt = texture2D(tDirt, wuv * 0.26).rgb;

        // Tri-planar rock for steep ground.
        vec3 bw = pow(abs(nrmW), vec3(4.0));
        bw /= (bw.x + bw.y + bw.z);
        vec3 rock = texture2D(tRock, vWPos.zy * 0.07).rgb * bw.x
                  + texture2D(tRock, wuv * 0.07).rgb * bw.y
                  + texture2D(tRock, vWPos.xy * 0.07).rgb * bw.z;

        float slope = 1.0 - nrmW.y;
        float rockMask = smoothstep(0.24, 0.4, slope + (macro2 - 0.5) * 0.12);
        float dirtMask = smoothstep(0.0, 1.0, vTrail + (macro2 - 0.5) * 0.3);

        vec3 ground = mix(grass, dirt, dirtMask);
        ground = mix(ground, rock, rockMask);

        // Lake shore: a pebbly beach just above the water, darker wet ground below.
        float above = vWPos.y - uWaterLevel;
        vec3 beach = texture2D(tDirt, wuv * 0.11).rgb * vec3(1.25, 1.2, 1.1);
        ground = mix(ground, beach, (1.0 - smoothstep(0.5, 4.0, above)) * 0.85);
        ground *= mix(0.55, 1.0, smoothstep(-2.0, 0.3, above));

        // Winter: snow settles on flatter ground; the trail is packed and
        // patchy, so some dirt shows through where riders have worn it.
        if (uSnow > 0.0) {
          float flatness = smoothstep(0.55, 0.85, nrmW.y + (macro2 - 0.5) * 0.25);
          vec3 snowCol = vec3(0.9, 0.93, 0.98) * (0.92 + macro * 0.12);
          float packed = 1.0 - dirtMask * smoothstep(0.35, 0.75, macro2 + texture2D(tMacro, wuv * 0.09).r * 0.5);
          ground = mix(ground, snowCol, uSnow * flatness * mix(0.55, 1.0, packed));
        }
        diffuseColor.rgb *= ground;
        `
      );
  };
  return mat;
}

/**
 * Adds tri-planar texturing (world-space projected) to a standard material.
 * Works for regular and instanced meshes. Used for rocks and the jumps.
 */
export function addTriplanar(material, texture, scale) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tTri = { value: texture };
    shader.uniforms.uTriScale = { value: scale };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTpPos;
        varying vec3 vTpNrm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 tpWorld = vec4(transformed, 1.0);
        vec3 tpNormal = objectNormal;
        #ifdef USE_INSTANCING
          tpWorld = instanceMatrix * tpWorld;
          tpNormal = mat3(instanceMatrix) * tpNormal;
        #endif
        tpWorld = modelMatrix * tpWorld;
        vTpPos = tpWorld.xyz;
        vTpNrm = normalize(mat3(modelMatrix) * tpNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tTri;
        uniform float uTriScale;
        varying vec3 vTpPos;
        varying vec3 vTpNrm;`
      )
      .replace(
        '#include <map_fragment>',
        `
        vec3 tpW = pow(abs(normalize(vTpNrm)), vec3(4.0));
        tpW /= (tpW.x + tpW.y + tpW.z);
        vec3 tpCol = texture2D(tTri, vTpPos.zy * uTriScale).rgb * tpW.x
                   + texture2D(tTri, vTpPos.xz * uTriScale).rgb * tpW.y
                   + texture2D(tTri, vTpPos.xy * uTriScale).rgb * tpW.z;
        diffuseColor.rgb *= tpCol;
        `
      );
  };
  return material;
}

/**
 * Makes instanced vegetation sway in the wind. Vertex height (position.y)
 * controls how far each vertex moves, so roots stay planted.
 */
export function addWind(material, strength = 0.25) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
        #else
          vec3 ip = vec3(0.0);
        #endif
        float hgt = max(position.y, 0.0);
        float gust = sin(uTime * 1.6 + ip.x * 0.31 + ip.z * 0.23) * 0.6 + sin(uTime * 3.7 + ip.x * 0.9) * 0.25;
        transformed.x += gust * hgt * ${strength.toFixed(3)};
        transformed.z += gust * hgt * ${(strength * 0.5).toFixed(3)};`
      );
  };
  return material;
}
