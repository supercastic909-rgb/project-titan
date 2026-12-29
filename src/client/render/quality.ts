// Graphics settings. Presets fill in every field; players can then change any of them.
export interface Gfx {
  height: number; // internal vertical resolution, 0 = native
  scale: number; // render scale 0.5..1.5
  auto: boolean; // lower the render scale automatically when frames are late
  tex: number; // texture size per layer: 256, 512, 1024
  aniso: number; // 1..16
  shadows: number; // 0 blob, 1 low, 2 high
  aa: number; // 0 off, 1 FXAA, 2 MSAA 2x, 4 MSAA 4x
  ao: number; // 0 off, 1 on, 2 high
  fx: number; // 0 low, 1 medium, 2 high
  detail: number; // surface detail: 0 flat, 1 normal maps, 2 plus reflections
  view: number; // 0 arena only, 1 near skyline, 2 full skyline
  post: number; // 0 off, 1 grade, 2 grade and bloom
  fps: number; // frame cap, 0 = display rate
  lowLatency: boolean; // desynchronized canvas, applied on next launch
  fov: number; // horizontal at 16:9
}
export type Preset = 'low' | 'medium' | 'high' | 'ultra';
export const PRESETS: Record<Preset, Omit<Gfx, 'fps' | 'lowLatency' | 'fov' | 'height' | 'auto'>> = {
  low: { scale: 0.8, tex: 256, aniso: 1, shadows: 0, aa: 0, ao: 0, fx: 0, detail: 0, view: 0, post: 0 },
  medium: { scale: 1, tex: 512, aniso: 4, shadows: 1, aa: 1, ao: 0, fx: 1, detail: 1, view: 1, post: 1 },
  high: { scale: 1, tex: 1024, aniso: 8, shadows: 2, aa: 2, ao: 1, fx: 2, detail: 2, view: 2, post: 2 },
  ultra: { scale: 1, tex: 1024, aniso: 16, shadows: 2, aa: 4, ao: 2, fx: 2, detail: 2, view: 2, post: 2 },
};
export const defaultGfx = (p: Preset): Gfx => ({ ...PRESETS[p], fps: 0, lowLatency: false, fov: 103, height: 0, auto: true });

/** First-launch guess from the GPU name. The in-game benchmark refines it. */
export function guessPreset(gpu: string, cores: number, mobile: boolean): Preset {
  const g = gpu.toLowerCase();
  if (/swiftshader|llvmpipe|software|basic render/.test(g)) return 'low';
  if (/rtx|rx [6-9]\d{3}|radeon pro w|arc|m[2-9] (pro|max|ultra)|apple m[3-9]/.test(g)) return 'ultra';
  if (/gtx 1[06]|gtx 9[78]|rx 5|vega (56|64)|apple m1|apple m2/.test(g)) return 'high';
  if (/hd graphics [2-5]\d{3}|hd graphics$|gma|mali|adreno [2-5]/.test(g) || cores <= 2) return 'low';
  return mobile ? 'low' : 'medium';
}
