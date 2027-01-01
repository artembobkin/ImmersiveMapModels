// Local material names keep recipes portable. Meshes and map pieces carry
// their own RGB values. Nothing in this path needs a region or a network call.
import { readText, writeJSON, type Files } from "../project/Files.ts";
import { Palette, type PaletteFile } from "./Palette.ts";

const initial: PaletteFile = {
  name: "Local",
  base: [["roof", "#CCCBC6"], ["rim", "#F5F3EC"]],
  walls: [["box", "#EEEDEA"]],
  props: [["frame", "#889398"]],
  landmark: [
    ["lm_white", "#F3F1EB"], ["lm_cream", "#E8D8BC"], ["lm_ochre", "#C5A16C"], ["lm_red", "#AD6356"],
    ["lm_rose", "#D2A497"], ["lm_green", "#789583"], ["lm_dark_green", "#48635B"], ["lm_gold", "#C8A363"],
    ["lm_stone", "#C5C0B4"], ["lm_dark", "#565B63"], ["lm_roof", "#C0BEB7"], ["lm_brownstone", "#946D59"],
    ["lm_dark_brick", "#78544C"], ["lm_limestone", "#E2DCCC"], ["lm_buff", "#DAC39F"], ["lm_granite", "#B8B4AC"],
    ["lm_patina", "#7BA598"], ["lm_steel", "#909AA3"], ["lm_cast_iron", "#5E6565"], ["lm_wood", "#A17D59"],
    ["lm_glass_blue", "#689FC5"], ["lm_glass_navy", "#45607A"], ["lm_glass_teal", "#699597"],
    ["lm_glass_green", "#7E9F94"], ["lm_glass_silver", "#B4C6CC"], ["lm_glass_grey", "#7F929C"],
    ["lm_glass_dark", "#44545E"], ["lm_glass_bronze", "#99826D"], ["lm_glass_copper", "#B98065"],
    ["lm_glass_gold", "#C9AE79"], ["lm_bronze", "#8C775D"], ["lm_bright_copper", "#BB8463"],
    ["lm_champagne", "#DDCCAB"], ["lm_corten", "#9E6447"], ["lm_aluminium", "#C9CFCE"],
    ["lm_dark_metal", "#626B6D"], ["lm_marble", "#EDEBE3"], ["lm_sandstone", "#DAC4A3"],
    ["lm_red_granite", "#AA8578"], ["lm_concrete", "#CACBC7"], ["lm_brick", "#AC705A"],
    ["lm_terracotta", "#BB7D61"], ["lm_slate", "#73808A"], ["lm_light_wood", "#D5B98D"],
    ["lm_black", "#383C40"], ["lm_yellow", "#E7C571"], ["lm_orange", "#D58950"], ["lm_burgundy", "#884951"],
    ["lm_pink", "#D9A4AF"], ["lm_lavender", "#B8ABCA"], ["lm_blue", "#608CB0"], ["lm_pale_blue", "#B8D1DB"],
    ["lm_navy", "#425C72"], ["lm_teal", "#4C8887"], ["lm_mint", "#A2C8B4"],
    // Soft tones made after the map's own: its plain white buildings, its water and its parks. A house in them is at home among those.
    ["lm_soft_white", "#F4F1EA"], ["lm_soft_cream", "#F1E6D0"], ["lm_soft_sand", "#E6D8BF"], ["lm_soft_slate", "#BCC5CB"],
    ["lm_soft_peach", "#F3DCC9"], ["lm_soft_butter", "#F1E8D0"],
    ["lm_soft_zinc", "#C9D3DB"], ["lm_soft_brick", "#DDB29C"], ["lm_soft_clay", "#DCA78E"], ["lm_soft_iron", "#C3C6C6"],
    ["lm_soft_blue", "#9FB9CD"], ["lm_soft_green", "#A9C3A4"], ["lm_soft_rose", "#D9AFA8"], ["lm_soft_bronze", "#A79C8C"],
  ],
  glass: [["lm_glass", "#849CA9"], ["lm_sky_glass", "#77A5C5"]],
  pane: "#8CC1EB",
};

/** Keep material names and values stable when resuming a project. Fail on a damaged file instead of silently changing its colours. */
export async function projectPalette(files: Files): Promise<Palette> {
  const path = "palette.json", existing = await readText(files, path);
  if (existing !== null) return Palette.from(JSON.parse(existing));
  const palette = Palette.from(initial);
  await writeJSON(files, path, initial);
  return palette;
}
