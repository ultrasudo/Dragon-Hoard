import { Uniform, type MeshPhysicalMaterial, type Texture } from "three";

// Approximate subsurface scattering with normalized wrap lighting. The studio
// has one directional key. Only its diffuse response changes, so the mask
// leaves reflections, transmission, ambient lighting and opacity intact.
const wrapLighting = /* glsl */ `
  #if NUM_DIR_LIGHTS > 0
    vec3 mask = texture2D(diffusionMap, vUv).rgb * diffusionStrength;
    const float wrap = 0.75;
    float cosine = dot(geometryNormal, directionalLights[0].direction);
    float wrapped = max(cosine + wrap, 0.0) / ((1.0 + wrap) * (1.0 + wrap));
    vec3 scattered = wrapped * directionalLights[0].color
      * BRDF_Lambert(material.diffuseContribution) * (1.0 - material.specularColor);
    reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, scattered, mask);
  #endif
`;

export function applyDiffusion(
  material: MeshPhysicalMaterial,
  map: Texture,
  strength: Uniform<number>,
) {
  // A diffusion-only preview still needs UVs when there is no base color.
  material.defines = { ...material.defines, USE_UV: 1 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.diffusionMap = new Uniform(map);
    shader.uniforms.diffusionStrength = strength;
    const lighting = "#include <lights_fragment_end>";
    shader.fragmentShader = `
      uniform sampler2D diffusionMap;
      uniform float diffusionStrength;
      ${shader.fragmentShader.replace(lighting, lighting + wrapLighting)}
    `;
  };
}
