// Teams painted with the source model's own livery (the downloaded MCL39's hand-made textures,
// CC BY 4.0 by shunqi; see the README's Credits) rather than a generated one.
//
// parts: per source material (the file's paint_<name>), the sizes its texture ships at in
// public/models/liveries/ (tools/car-asset/source-livery.mjs writes them from the source's
// textures). The main body's is the team's livery texture (src/carAsset.js liveryOf: <team>.webp
// and <team>-2k.webp); each other part's is <team>-<name>.webp, which src/carAsset.js paints that
// part with. A painted part not listed keeps the team's paint (front_wing_c: its texture is a flat
// beige base under a few black shapes, which read as stray grey brackets and fins on the wing;
// the front wheel covers aren't on the 2026 car).
//
// number: the car's own race number, drawn over the texture (the source's artwork carries none):
// on the nose top at z (m, the car frame), in that ink (src/teams/livery.js noseNumber).
export const SOURCE_LIVERY = {
  mclaren: {
    parts: {
      main_body: [1024, 2048],
      front_wing: [1024],
      rear_wing: [1024],
      halo: [512],
      headrest: [512],
      mirror: [512],
      rear_wheel_cover: [512],
    },
    number: { z: 1.34, ink: 0x18191c },
  },
};

/** The file a source part's texture ships in (under public/models/liveries/). */
export const sourceLiveryFile = (team, name, size) => (name === 'main_body' ? `${team}${size > 1024 ? '-2k' : ''}.webp` : `${team}-${name}.webp`);
