export function reef({ w, h, x, rect, polygon, sky, random, layer }) {
  const floor = h - 5;
  const rng = random(207);
  const range = (min, max) => min + rng() * (max - min);
  const integer = (min, max) => Math.floor(range(min, max + 1));

  function terrain(level, jag, spacing, fill, highlight) {
    const points = [[0, level + integer(-jag, jag)]];
    for (let px = spacing; px < w; px += spacing) {
      points.push([px, level + integer(-jag, jag)]);
    }
    points.push([w, level + integer(-jag, jag)]);
    polygon([...points, [w, h], [0, h]], fill);
    polygon([...points, ...points.map(([px, py]) => [px, py + 2]).reverse()], highlight);
  }

  const back = layer(() => {
    sky('#15688a', '#104d77', '#183958', '#0b203a', '#161d37');
    for (const [offset, lean, size] of [[-84, -28, 24], [-47, -25, 15], [-17, -28, 26], [11, 14, 11], [27, 21, 25], [73, 39, 31]]) {
      const top = x + offset;
      polygon([[top, 0], [top + size / 2, 0], [top + size + lean, 72], [top + lean - size, 72]], '#9df9f509');
      polygon([[top + 2, 0], [top + size / 4, 0], [top + lean + size / 3, 51], [top + lean - size / 2, 51]], '#bdf7f514');
    }
    for (let i = 0; i < w / 2; i++) {
      const px = integer(0, w);
      const py = integer(0, 11);
      rect(px, py, integer(2, 13), 1, ['#86deed25', '#93e8e310', '#6ac8da23'][i % 3]);
      if (py < 5) rect(px + 4, py + 1, integer(1, 4), 1, '#adf3eb29');
    }
    for (let i = 0; i < w * 1.6; i++) {
      const py = integer(7, h - 12);
      rect(integer(0, w), py, 1, 1, i % 7 ? '#b0e9df19' : '#aeead63b');
    }
    for (let px = -15; px < w + 15; px += integer(15, 34)) {
      const tip = integer(56, 75);
      const peak = integer(6, 16);
      polygon([[px - 13, h], [px - 10, tip + 16], [px - 3, tip + 5], [px + 2, tip + 5],
        [px + 4, tip], [px + 9, tip + 1], [px + 12, tip + 7], [px + peak, tip + 7], [px + peak + 12, h]], '#11334c');
      polygon([[px - 10, tip + 16], [px - 3, tip + 5], [px + 2, tip + 5], [px + 4, tip],
        [px + 9, tip + 1], [px + 12, tip + 7], [px + 4, tip + 10], [px - 2, tip + 13]], '#1a4160');
    }
    terrain(h - 14, 3, 8, '#14253e', '#1e3c55');
    for (let i = 0; i < w / 2; i++) {
      const py = integer(h - 17, h - 3);
      rect(integer(0, w), py, integer(1, 4), 1, i % 2 ? '#36506563' : '#5c77813d');
    }
  });

  // Draw branches in tapered pixels so each coral has a lit edge and a dark core.
  function branch(ax, ay, bx, by, thickness, dark, base, light) {
    const distance = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    for (let step = 0; step <= distance; step++) {
      const px = Math.round(ax + (bx - ax) * step / distance);
      const py = Math.round(ay + (by - ay) * step / distance);
      const width = Math.max(1, Math.round(thickness - step / distance));
      rect(px, py, width + 1, 2, dark);
      rect(px, py, width, 1, base);
      if (step % 3 === 0) rect(px, py, 1, 1, light);
    }
  }

  function coral(cx, cy, size, palette) {
    const [dark, base, light, tip] = palette;
    const point = (px, py) => [cx + Math.round(px * size), cy + Math.round(py * size)];
    const stalks = [
      [[0, 0], [-1, -8], [0, -15], [-2, -23]],
      [[0, -4], [4, -10], [6, -17], [10, -21]],
      [[-1, -7], [-5, -12], [-8, -16], [-8, -20]],
      [[-5, -12], [-10, -13], [-14, -17]],
      [[5, -12], [10, -13], [13, -16]],
      [[0, -14], [3, -19], [3, -25]],
      [[10, -13], [14, -13], [17, -15]],
    ];
    for (const stalk of stalks) {
      for (let i = 1; i < stalk.length; i++) {
        branch(...point(...stalk[i - 1]), ...point(...stalk[i]), Math.max(2, 3 * size) - i / 3, dark, base, light);
      }
      const [tx, ty] = point(...stalk.at(-1));
      rect(tx, ty, 2, 1, tip);
      rect(tx - 1, ty + 1, 1, 1, light);
    }
  }

  const magenta = ['#432948', '#a54a72', '#e47d94', '#ffc5af'];
  const orange = ['#593348', '#b25b59', '#ed9366', '#ffd095'];
  const lavender = ['#2a3251', '#63578a', '#a68dc2', '#e7c1d7'];
  const teal = ['#183b50', '#25667c', '#4e9da4', '#8fd4bc'];

  const front = layer(() => {
    terrain(h - 3, 3, 6, '#171e34', '#253850');
    for (const [offset, y, size, palette] of [[-137, h, .9, teal], [-92, h + 1, .65, lavender], [-52, h - 1, 1.18, magenta],
      [-38, h + 1, .63, teal], [-22, h + 1, .48, orange], [1, h + 1, .57, lavender], [24, h + 3, .62, teal],
      [39, h + 1, 1.31, orange], [54, h + 4, 1.04, magenta], [89, h + 2, .88, teal]]) {
      if (x + offset > -18 && x + offset < w + 18) coral(x + offset, y, size, palette);
    }
    for (let px = -9; px < w; px += integer(18, 31)) {
      const py = floor + integer(1, 6);
      const height = integer(3, 7);
      const width = integer(5, 12);
      const rock = [[px, py + 6], [px + 2, py], [px + width - 4, py - height], [px + width, py - height + 1],
        [px + width + 4, py + 1], [px + width + 6, py + 6]];
      polygon(rock, '#20263e');
      polygon([rock[1], rock[2], rock[3], [px + width + 2, py], [px + 4, py + 2]], '#334054');
      rect(px + width - 5, py - height + 1, 3, 1, '#566478');
    }
    for (const [offset, length] of [[-67, 12], [-46, 7], [34, 13], [58, 16]]) {
      const px = x + offset;
      for (let i = 0; i < 6; i++) {
        const tip = h - length + integer(-4, 4);
        branch(px + i, h, px + i * 3 - 4, tip, 2, '#193848', '#387468', '#6a9d80');
      }
    }
    for (let i = 0; i < w; i++) {
      rect(integer(0, w), integer(h - 5, h - 1), integer(1, 3), 1, i % 6 ? '#61566562' : '#dd9c6a50');
    }
  });

  function submarine(px, py, t) {
    const plate = (points, color) => polygon(points.map(([dx, dy]) => [px + dx, py + dy]), color);
    const mark = (dx, dy, sw, sh, color) => rect(px + dx, py + dy, sw, sh, color);
    plate([[-23, -2], [-63, -15], [-70, -16], [-69, 17], [-55, 13], [-23, 3]], '#a7ffda0d');
    plate([[-23, -2], [-57, -10], [-59, 10], [-23, 3]], '#dbffd014');
    plate([[-23, -1], [-45, -5], [-46, 6], [-23, 2]], '#fff1a61f');

    // The stern and tower sit behind the stepped silhouette of the pressure hull.
    mark(26, 0, 7, 4, '#754650');
    mark(29, 0, 4, 1, '#e3a059');
    const blades = Math.round(Math.sin(t * 23) * 4);
    mark(32, -2 - Math.abs(blades), 2, 8 + 2 * Math.abs(blades), '#3e5260');
    mark(33, -1 - Math.abs(blades), 1, 6 + 2 * Math.abs(blades), '#91a0a2');
    plate([[10, -3], [13, -12], [19, -12], [24, -4]], '#77434a');
    plate([[12, -4], [14, -11], [18, -11], [21, -5]], '#d2844b');
    mark(15, -10, 4, 1, '#f4c06c');
    plate([[-8, -7], [-8, -13], [-5, -16], [6, -16], [10, -13], [10, -7]], '#493741');
    mark(-6, -14, 13, 6, '#dea447');
    mark(-4, -15, 9, 1, '#ffd477');
    mark(-6, -13, 4, 3, '#ffe29b');
    mark(1, -23, 3, 8, '#534653');
    mark(1, -23, 6, 2, '#cc975d');
    mark(1, -23, 5, 1, '#ffe59d');
    mark(6, -22, 1, 1, '#9bdfc9');

    const outline = [[-29, -2], [-27, -7], [-22, -11], [-14, -12], [12, -12], [21, -9], [27, -5],
      [30, -1], [30, 5], [26, 9], [19, 12], [11, 13], [-12, 13], [-21, 11], [-27, 7], [-29, 4]];
    plate(outline, '#4b3343');
    plate([[-28, -2], [-25, -7], [-21, -10], [-13, -11], [12, -11], [20, -8], [26, -5], [29, -1],
      [29, 4], [24, 8], [18, 11], [10, 12], [-11, 12], [-21, 10], [-26, 6], [-28, 3]], '#cc783a');
    plate([[-27, -2], [-24, -7], [-19, -10], [12, -10], [20, -7], [26, -4], [28, 0], [25, 4],
      [17, 7], [-19, 7], [-25, 4]], '#f1b34b');
    plate([[-26, -3], [-23, -7], [-17, -9], [12, -9], [20, -6], [24, -3], [15, -5], [-17, -5], [-22, -3]], '#ffda76');
    plate([[-25, 5], [-19, 8], [-11, 10], [16, 10], [25, 6], [23, 9], [15, 12], [-11, 12], [-21, 10]], '#a9593d');
    mark(-26, -1, 4, 5, '#9c5d3f');
    mark(-28, 0, 4, 3, '#ffe8ae');
    mark(-28, 0, 2, 2, '#fff7cd');
    mark(-18, -9, 10, 1, '#fff0a1');
    mark(8, -8, 7, 1, '#ffeca0');
    mark(-20, 8, 12, 1, '#e89944');
    mark(7, 8, 8, 1, '#e89944');
    mark(19, -2, 5, 6, '#c68441');
    for (let vent = 0; vent < 3; vent++) mark(19 + vent * 2, -1, 1, 3, '#794542');
    mark(19, 4, 5, 1, '#ffd271');
    mark(14, 6, 2, 1, '#ffe589');
    mark(-19, 5, 2, 1, '#ffe589');

    // Porthole rims have opposing warm highlights and cold reflected glass.
    for (const [cx, cy, size] of [[-12, 0, 7], [5, 0, 5]]) {
      const circle = (radius, color) => plate([
        [cx - radius + 2, cy - radius], [cx + radius - 2, cy - radius],
        [cx + radius, cy - radius + 2], [cx + radius, cy + radius - 2],
        [cx + radius - 2, cy + radius], [cx - radius + 2, cy + radius],
        [cx - radius, cy + radius - 2], [cx - radius, cy - radius + 2],
      ], color);
      circle(size, '#986044');
      circle(size - 1, '#ffde8d');
      circle(size - 2, '#183f58');
      mark(cx - size + 3, cy - size + 3, size - 2, 2, '#74c4c6');
      mark(cx - size + 3, cy - size + 3, 2, 1, '#c9f4de');
      mark(cx + 1, cy + size - 4, size - 3, 1, '#3f8193');
    }
    // The nearer skid and a single blinking navigation lamp.
    mark(-12, 12, 2, 3, '#673f47');
    mark(12, 12, 2, 3, '#673f47');
    mark(-15, 14, 32, 2, '#77534d');
    mark(-13, 14, 27, 1, '#be854d');
    mark(24, -5, 2, 1, Math.sin(t * 4) > 0.4 ? '#bcffe1' : '#749f78');
  }

  const fish = Array.from({ length: 31 }, (_, i) => ({
    offset: range(0, w + 50),
    depth: i < 13 ? range(17, 29) : i < 25 ? range(60, 75) : range(31, 57),
    speed: i < 13 ? range(11, 14) : range(6, 10),
    direction: i < 13 ? 1 : -1,
    phase: range(0, Math.PI * 2),
    size: i < 25 && i % 3 !== 0 ? 2 : 1,
    bright: i < 13 ? '#70c1cd' : '#4a91ab',
    dark: i < 13 ? '#427f9d' : '#316481',
  }));
  const drift = Array.from({ length: 26 }, () => [range(-57, 70), range(0, h), range(2, 6), range(0, Math.PI * 2)]);

  return (t) => {
    back();
    for (const f of fish) {
      const travel = (f.offset + t * f.speed) % (w + 50);
      const px = Math.round(f.direction > 0 ? travel - 20 : w + 20 - travel);
      const py = Math.round(f.depth + Math.sin(t * 1.5 + f.phase) * 2);
      const tail = Math.sin(t * 13 + f.phase) > 0 ? 2 : 3;
      rect(px - f.direction * tail, py - 1, 1, f.size + 1, f.dark);
      rect(px - 1, py, f.size + 2, f.size, f.bright);
      if (f.size === 2) {
        rect(px, py - 1, 2, 1, f.dark);
        rect(px + f.direction, py, 1, 1, '#b0d6d7');
      }
    }
    for (const [dx, dy, speed, phase] of drift) {
      const py = h - (dy + t * speed) % h;
      rect(x + dx + Math.sin(t + phase) * 3, py, 1, 1, '#ace7d45c');
    }
    const px = x + Math.round(Math.sin(t * 0.74) * 5);
    const py = Math.round(h * 0.47 + Math.sin(t * 1.3) * 2);
    submarine(px, py, t);
    for (let i = 0; i < 12; i++) {
      const age = (t * 12 + i * 6.2) % 76;
      const bx = Math.round(px + 34 + age * 0.21 + Math.sin(age / 11 + i) * 3);
      const by = Math.round(py - age * 0.71 + 2);
      if (age < 20 || i % 3 === 0) rect(bx, by, 1, 1, '#bcf0db9c');
      else {
        rect(bx + 1, by, 2, 1, '#c2efe3a6');
        rect(bx, by + 1, 1, 2, '#81c7ce9c');
        rect(bx + 3, by + 1, 1, 2, '#81c7ce6b');
        rect(bx + 1, by + 3, 2, 1, '#81c7ce6b');
      }
    }
    front();
  };
}
