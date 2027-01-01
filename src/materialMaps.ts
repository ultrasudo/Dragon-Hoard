// Match complete tokens, preferring the longest suffix. "Metal_Plate_rough"
// describes a roughness map, even though the material name contains "Metal".
const diffusionNames = [
  "diffusion",
  "sss",
  "subsurface",
  "subsurfacescattering",
];
const diffusionSuffixes = [
  "",
  "map",
  "mask",
  "color",
  "colour",
  "weight",
  "strength",
  "amount",
];
const aliases = {
  "Base color":
    "basecolor basecolour basecol albedo albedotransparency diffuse diffusemap diffusecolor diffusecolour diff color colour col clr bc alb d",
  Normal: "normal normals normalmap nor nrm norm n",
  "Normal GL":
    "normalgl normalopengl openglnormal glnormal norgl noropengl nrmgl nrmopengl normgl ngl",
  "Normal DX":
    "normaldx normaldirectx directxnormal dxnormal nordx nordirectx nrmdx nrmdirectx normdx ndx",
  Roughness: "roughness rough rgh r",
  Metallic: "metallic metalness metal met mtl m",
  "Ambient occlusion": "ambientocclusion occlusion ambientocc ao occ",
  Height: "height heightmap h",
  Displacement: "displacement displacementmap displace displ disp dispmap dis",
  Bump: "bump bumpmap bmp",
  Opacity: "opacity alpha transparency mask opac",
  Diffusion: diffusionNames
    .flatMap((name) => diffusionSuffixes.map((suffix) => name + suffix))
    .join(" "),
  Refraction:
    "refraction refract refr refractionmap refractionmask refractioncolor refractioncolour refractionweight refractionamount refractionlevel",
  Transmission:
    "transmission transmissionmap transmissionmask transmissionweight transmissioncolor transmissioncolour",
  IOR: "ior iormap refractionior refractionindex refractiveindex indexofrefraction",
  Emission: "emission emissive emit emiss glow e",
  Specular: "specular spec spc s",
  Glossiness: "glossiness gloss smoothness smooth",
  ORM: "orm arm aoroughmetal aoroughnessmetallic occlusionroughnessmetallic ambientocclusionroughnessmetallic occlusionroughnessmetalness",
  RMA: "rma roughnessmetallicao roughnessmetallicambientocclusion",
  Other: "",
};
export type MapRole = keyof typeof aliases;
export const mapRoles = Object.keys(aliases) as MapRole[];
const roles = new Map<string, MapRole>();
for (const role of mapRoles)
  for (const token of aliases[role].split(" "))
    if (token) roles.set(token, role);

const descriptor =
  /^(?:\d+k|\d+x\d+|128|256|512|1024|2048|4096|8192|16384|8bit|16bit|32bit|high|mid|medium|low|raw|shared|jpe?g|png|tiff?|exr)$/i;

export function identifyMap(path: string): { name: string; map: MapRole } {
  const parts = path.split("/");
  const stem = parts.pop()!.replace(/\.[^.]+$/, "");
  // Keep source offsets so splitting DarkOakBaseColor leaves the original DarkOak intact.
  const tokens = [
    ...stem.matchAll(/[^_. -]+?(?=$|[_. -]|(?<=[a-z])(?=[A-Z]))/g),
  ].filter(([word]) => !descriptor.test(word));
  let map: MapRole = "Other";
  for (let end = tokens.length; end > 0 && map === "Other"; end--) {
    for (let start = Math.max(0, end - 4); start < end; start++) {
      const key = tokens
        .slice(start, end)
        .map(([word]) => word)
        .join("")
        .toLowerCase()
        .replace(
          /(disp|displ|displace|displacement|height|bump|nor|nrm|normal|diffusion|sss|subsurface(?:scattering)?)(8|16|32)$/,
          "$1",
        );
      const role = roles.get(key);
      if (!role || (end < tokens.length && key.length === 1)) continue;
      map = role;
      tokens.splice(start, end - start);
      break;
    }
  }
  const parent = parts
    .reverse()
    .find(
      (part) =>
        !descriptor.test(part) &&
        !/^(?:maps?|textures?|materials?)$/i.test(part),
    );
  const name = tokens
    .map((token, i) => {
      if (!i) return token[0];
      const previous = tokens[i - 1];
      const separator = stem.slice(
        previous.index! + previous[0].length,
        token.index,
      );
      return (/^[_. -]*$/.test(separator) ? separator : "_") + token[0];
    })
    .join("");
  return { name: name || parent || "Material", map };
}
