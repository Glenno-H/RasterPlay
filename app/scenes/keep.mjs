export function keep({ w, h, x, rect, polygon: drawPolygon, sky, random, layer }) {
  const ink = '#443d57';
  const stoneSun = '#ffebbf';
  const stone = '#e8b98f';
  const stoneShade = '#b98385';
  const roofSun = '#c26474';
  const roofShade = '#773d62';
  const grassSun = '#a6c877';
  const grass = '#548d68';
  const grassShade = '#326c60';
  const wrap = (value, range) => ((value % range) + range) % range;

  function block(left, top, width, height, color) {
    rect(x + left, top, width, height, color);
  }

  const polygon = (points, color) => drawPolygon(points, color, x);

  function cloud(left, top, scale, light, mid, shade) {
    const puff = (a, b, width, height, color) => rect(
      left + a * scale, top + b * scale, Math.ceil(width * scale), Math.ceil(height * scale), color,
    );
    puff(2, 6, 31, 3, shade);
    puff(6, 9, 21, 1, shade);
    puff(0, 6, 11, 1, mid);
    puff(5, 4, 10, 4, mid);
    puff(11, 1, 10, 7, mid);
    puff(14, 0, 5, 2, light);
    puff(18, 2, 6, 6, mid);
    puff(23, 4, 7, 4, mid);
    puff(28, 5, 7, 3, mid);
    puff(6, 4, 5, 1, light);
    puff(11, 2, 3, 2, light);
    puff(21, 3, 3, 1, light);
    puff(25, 5, 5, 1, light);
    puff(34, 7, 3, 1, shade);
  }

  function islet(left, top, size, remote) {
    const crown = remote ? '#78ab90' : '#82ac6f';
    const shadow = remote ? '#6c8a8b' : '#526378';
    const face = remote ? '#93a394' : '#788579';
    polygon([[left, top], [left + size, top], [left + size - 3, top + 3],
      [left + size - 6, top + 4], [left + size - 8, top + 8], [left + 4, top + 5]], shadow);
    block(left + 1, top - 1, size - 3, 2, crown);
    block(left + 4, top - 2, 5, 1, crown);
    block(left + 3, top + 2, 5, 1, face);
    block(left + 6, top + 3, 3, 1, face);
  }

  const atmosphere = layer(() => {
    sky('#75aebb', '#9dc7bb', '#f2ceac', '#f5c1aa', '#aad7c7', '#72abaf');
    // A warm sun breaks through haze behind the east tower.
    for (let row = -15; row <= 15; row++) {
      const radius = Math.floor(Math.sqrt(225 - row * row));
      block(21 - radius, 25 + row, radius * 2 + 1, 1, '#ffe0b2');
    }
    for (let row = -11; row <= 11; row++) {
      const radius = Math.floor(Math.sqrt(121 - row * row));
      block(21 - radius, 25 + row, radius * 2 + 1, 1, '#ffebbc');
    }
    const dust = random(516);
    for (let i = 0; i < w / 2; i++) {
      const px = Math.floor(dust() * w);
      const py = 15 + Math.floor(dust() * (h - 17));
      const color = py < 48 ? '#fff0cf33' : '#fef4dd40';
      rect(px, py, 1, 1, color);
    }
    block(-56, 34, 15, 1, '#f6dec2');
    block(-53, 36, 9, 1, '#eedbc0');
    block(31, 33, 18, 1, '#fff0c880');
    block(37, 35, 20, 1, '#fff0c870');
    block(45, 21, 11, 1, '#e0dfbc');
  });

  const distantTerrain = layer(() => {
    islet(-73, 53, 17, true);
    islet(-51, 67, 12, true);
    islet(35, 47, 16, true);
    islet(-98, 66, 20, true);
    islet(43, 64, 17, false);
    islet(-43, 78, 15, false);
    block(-68, 49, 3, 4, '#739a83');
    block(-67, 48, 1, 2, '#8fb08b');
    block(39, 43, 3, 4, '#719b85');
    block(40, 42, 1, 1, '#91b18e');
    block(-38, 74, 1, 3, '#526f69');
    block(-39, 73, 3, 2, '#7ba474');
    block(49, 60, 1, 3, '#526f69');
    block(48, 58, 3, 3, '#7ba474');
    block(49, 57, 1, 1, '#a7bd84');
  });

  function arch(left, top, height, width = 3) {
    block(left + 1, top, width - 2, 1, ink);
    block(left, top + 1, width, height - 1, '#694e6a');
    block(left + 1, top + 2, width - 2, height - 2, '#f6c77e');
    block(left + 1, top + height - 1, width, 1, '#c38e87');
    block(left, top + height, width + 1, 1, stoneSun);
  }

  function tower(left, top, width, base) {
    block(left, top, width, base - top, ink);
    block(left + 1, top, width - 2, base - top - 1, stone);
    block(left + 1, top + 1, 2, base - top - 2, stoneSun);
    block(left + width - 4, top + 1, 3, base - top - 2, stoneShade);
    block(left + 1, top + 2, width - 2, 1, '#9c697c');
    arch(left + Math.floor(width / 2) - 2, top + 6, 5);
    if (base - top > 18) arch(left + Math.floor(width / 2) - 2, top + 16, 4);
    block(left + 2, base - 5, 2, 1, '#c99786');
    block(left + 5, base - 3, 2, 1, '#c99786');
    block(left + 1, base - 2, width - 2, 1, '#a16e7e');
  }

  function roof(left, top, width, base) {
    const peak = left + Math.floor(width / 2) - 1;
    polygon([[peak, top], [peak + 3, top + 2], [left + width - 3, base - 3],
      [left + width, base], [left, base], [left + 3, base - 4]], ink);
    polygon([[peak + 1, top + 2], [left + width - 2, base - 1],
      [left + 2, base - 1]], roofSun);
    polygon([[peak + 1, top + 3], [left + width - 2, base - 1],
      [peak + 1, base - 1]], roofShade);
    block(peak - 1, top + 4, 1, 3, '#e09189');
    block(peak - 3, base - 4, 3, 1, '#e09189');
    block(peak + 2, base - 4, 3, 1, '#a3536d');
    block(left + 2, base, width - 4, 1, '#dfad93');
  }

  const keepAndIsland = layer(() => {
    // Rock strata, overhanging shelves, and a broad shelf of turf.
    polygon([[-31, 59], [-19, 54], [10, 54], [24, 55], [31, 59], [29, 66],
      [24, 69], [20, 74], [14, 75], [10, 81], [4, 84], [1, 90], [-4, 88],
      [-8, 83], [-14, 81], [-18, 76], [-24, 74], [-28, 69]], '#4c4960');
    polygon([[-31, 59], [-20, 58], [-9, 62], [-4, 70], [3, 71], [0, 85],
      [-6, 83], [-11, 77], [-16, 76], [-19, 72], [-25, 70], [-28, 65]], '#8d7b80');
    polygon([[-13, 63], [0, 60], [10, 64], [10, 70], [5, 77], [4, 83],
      [0, 89], [1, 76], [-4, 74], [-9, 68]], '#696178');
    polygon([[6, 60], [29, 59], [28, 65], [20, 68], [18, 72], [12, 71],
      [9, 75], [6, 74], [12, 66]], '#77727c');
    polygon([[-30, 59], [-21, 55], [-10, 54], [-6, 53], [13, 53], [23, 54],
      [31, 58], [30, 62], [23, 64], [13, 64], [10, 67], [4, 64], [-6, 66],
      [-12, 63], [-19, 66], [-22, 63], [-28, 63]], grassShade);
    polygon([[-30, 59], [-21, 55], [-10, 54], [13, 54], [23, 55], [31, 58],
      [28, 60], [18, 61], [9, 60], [4, 62], [-3, 60], [-11, 62], [-24, 62]], grass);
    block(-28, 59, 10, 1, grassSun);
    block(-13, 59, 8, 1, grassSun);
    block(22, 58, 5, 1, grassSun);
    block(5, 61, 7, 1, grassSun);
    for (const [left, top, width, stone] of [
      [-26, 66, 5, '#b59a89'], [-21, 70, 6, '#665970'], [-19, 72, 4, '#ae938b'],
      [-12, 76, 5, '#ae938b'], [-13, 69, 5, '#b39c8b'], [-8, 71, 5, '#5e526b'],
      [1, 79, 2, '#97858b'], [7, 74, 3, '#9c8589'], [17, 70, 3, '#a68a8b'],
      [23, 65, 5, '#b2978d'], [11, 68, 3, '#534b62'],
    ]) block(left, top, width, 1, stone);

    // The chapel and its central spire rise above the outer walls.
    block(-13, 31, 26, 25, ink);
    block(-12, 32, 24, 24, stone);
    block(-12, 32, 10, 23, stoneSun);
    block(7, 30, 5, 25, stoneShade);
    polygon([[-15, 33], [-8, 26], [9, 26], [15, 33]], roofShade);
    polygon([[-14, 32], [-8, 27], [4, 27], [7, 32]], roofSun);
    tower(-6, 22, 12, 50);
    roof(-8, 9, 16, 22);
    arch(-10, 36, 5);
    arch(7, 36, 5);

    tower(-23, 35, 10, 57);
    roof(-25, 24, 14, 35);
    tower(13, 29, 13, 56);
    roof(11, 15, 17, 29);

    // The gatehouse, lit cornices, window recess, and brickwork.
    block(-16, 46, 31, 12, ink);
    block(-15, 47, 29, 10, stone);
    block(-15, 47, 20, 2, stoneSun);
    block(8, 48, 6, 9, stoneShade);
    for (let left = -16; left < 15; left += 5) {
      block(left, 44, 3, 3, ink);
      block(left + 1, 44, 2, 2, stoneSun);
    }
    block(-15, 49, 29, 1, '#cc9685');
    block(-3, 51, 7, 7, '#75536b');
    block(-2, 50, 5, 1, stoneSun);
    block(-2, 52, 5, 6, ink);
    block(0, 52, 2, 5, '#65516b');
    block(-9, 52, 3, 1, '#c48d7f');
    block(-12, 54, 4, 1, '#c48d7f');
    block(5, 54, 3, 1, '#f6d2a0');
    block(10, 51, 2, 1, '#dba58b');
    block(-3, 58, 7, 1, '#d7a786');
    block(-4, 59, 9, 1, '#f0c59b');
    block(-3, 60, 8, 1, '#c29e86');

    // Cypress silhouettes, hedges, and tiny flowers on the green.
    for (const [left, top, height] of [[-27, 50, 8], [-23, 52, 6], [26, 50, 9],
      [29, 54, 5], [11, 53, 6], [-15, 54, 5]]) {
      polygon([[left + 1, top], [left + 2, top + 1], [left + 4, top + height],
        [left - 1, top + height], [left, top + 3]], '#2f6c5c');
      block(left, top + 3, 1, height - 3, '#73a773');
      block(left + 1, top + height, 1, 1, '#7f6b71');
    }
    const flowers = random(700);
    for (let i = 0; i < 37; i++) {
      const px = Math.floor(flowers() * 59) - 29;
      const py = Math.floor(flowers() * 3) + 59;
      if (px > -5 && px < 6) continue;
      const color = ['#dabe8d', '#b2c97d', '#e6bcaa', grassShade][i % 4];
      block(px, py, 1, 1, color);
    }
  });

  function fallingWater(left, top, end, width, t) {
    const step = Math.floor(t * 15);
    for (let row = top; row < end; row++) {
      const thin = row >= end - 4 ? 1 : 0;
      const outset = row >= top + 3 ? -1 : 0;
      block(left + outset + thin, row, width - thin, 1, row < top + 2 ? '#bdeac8' : '#71bfbd');
      if (wrap(row - step, 11) < 6) {
        block(left + outset + 1, row, 1, 1, row > end - 4 ? '#bce9d1' : '#d4f3d3');
      }
      if (width > 2 && wrap(row - step + 4, 13) < 3) {
        block(left + outset + width - 1, row, 1, 1, '#438f9e');
      }
    }
    const drip = Math.floor(t * 16) % 7;
    block(left + (drip % 3) - 1, end + drip, 1, 2, '#a2d8cb');
  }

  function flag(left, top, height, length, color, light, t) {
    block(left, top, 1, height, '#67495f');
    block(left, top, 1, 1, '#f5c27f');
    for (let n = 1; n <= length; n++) {
      const rise = Math.round(Math.sin(t * 5 - n * 0.65) * (n / length));
      block(left + n, top + 1 + rise, 1, n > length * 0.72 ? 2 : 3, color);
      if (n % 3 !== 0) block(left + n, top + 1 + rise, 1, 1, light);
    }
  }

  const clouds = [
    [0.05, 23, 0.75, 1.4], [0.15, 49, 1.45, 2.1], [0.33, 40, 0.9, 1.7],
    [0.48, 56, 1.1, 2.4], [0.63, 23, 0.67, 1.6], [0.81, 36, 0.83, 1.8],
    [0.94, 54, 1.16, 2], [0.39, 71, 1.45, 2.6], [0.09, 75, 1.28, 2.2],
    [0.84, 74, 1.27, 2.1],
  ];
  return (t) => {
    atmosphere();
    for (const [position, top, scale, speed] of clouds) {
      const left = wrap(position * w + t * speed + 54, w + 108) - 54;
      const mid = top < 60 ? '#f6dec7' : '#d2e3ce';
      const shade = top < 60 ? '#dfc5b9' : '#aaccc1';
      cloud(left, top, scale, '#fff0d2', mid, shade);
    }
    distantTerrain();
    fallingWater(43, 65, 72, 2, t + 0.6);
    fallingWater(-46, 67, 72, 2, t + 1.5);
    keepAndIsland();
    fallingWater(-21, 62, 81, 4, t);
    fallingWater(20, 62, 77, 3, t + 0.8);
    flag(-1, 4, 6, 8, '#b95773', '#e8868b', t);
    flag(19, 11, 5, 6, '#bb7267', '#f1b886', t + 0.4);
    flag(-19, 20, 5, 5, '#af607b', '#e69897', t + 1);
    for (const [offset, top, phase] of [[-38, 30, 0], [-35, 28, 2], [31, 40, 4]]) {
      const flight = wrap(t * 2.5 + phase * 2, 28) - 10;
      const flap = Math.round(Math.sin(t * 9 + phase));
      block(offset + flight, top, 2, 1, '#716d7e');
      block(offset + flight - 1, top + flap, 1, 1, '#716d7e');
      block(offset + flight + 2, top + flap, 1, 1, '#716d7e');
    }
    const haze = Math.sin(t * 0.34) * 4;
    cloud(x - 34 + haze, 82, 0.85, '#f6e9cf', '#e3e7d2', '#b3d5c6');
    cloud(x + 18 - haze, 83, 1.17, '#f8e9cf', '#dfebd6', '#aed0bf');
  };
}
