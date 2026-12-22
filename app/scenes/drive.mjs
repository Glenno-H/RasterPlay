// Coast road at golden hour. Draw road markings and palms in perspective.
export function drive({ w, h, x, rect, sky, random, layer }) {
  const rand = random(83);
  const horizon = 48;
  const coast = layer(() => {
    sky("#321965", "#b34594", "#ff7c6a", "#ffd479", "#9967a0", "#281549");
    for (let n = 0; n < w / 2; n++) {
      const u = rand() * w, v = 10 + rand() * 28;
      rect(u, v, 3 + rand() * 17, 1, "#ffb48b44");
      rect(u + 4, v - 1, 3 + rand() * 5, 1, "#ffb48b33");
    }
    for (let y = -20; y <= 20; y++) {
      const half = Math.round(Math.sqrt(400 - y * y));
      rect(x - half, 30 + y, half * 2 + 1, 1, y < 4 ? "#fff39e" : "#ffe588");
    }
    rect(0, horizon, w, 12, "#834ca1");
    for (let j = 0; j < 94; j++)
      rect(rand() * w, horizon + rand() * 10, 1 + rand() * 16, 1, "#ef7ba7");
    for (let i = -1; i <= 1; i += 2) {
      let v = 45;
      for (let d = 8; d < w; d++) {
        v = .85 * v + .15 * (44 - 11 * Math.sin(d / 24) ** 2) + rand() * 2 - 1;
        rect(x + i * d, v, 1, 49 - v, "#ad4d92");
        if (d > 26) {
          const y = v + 9 - 7 * Math.sin(d / 14);
          rect(x + i * d, y, 1, 51 - y, "#663579");
        }
      }
    }
    rect(0, 56, w, h - 56, "#43255c");
    for (let i = 0; i < 320; i++) rect(rand() * w, 56 + rand() * 36, 7 + rand() * 10, 1, "#842b68");
  });

  function palm(u, v, size, dir) {
    const shade = "#281644";
    const length = Math.round(size);
    const head = v - length;
    const bend = Math.floor(length / 7) * dir;
    for (let j = 0; j < length; j++) {
      const base = u - bend * (1 - j / length) ** 2;
      rect(base, head + j, 1 + j / 15, 1, shade);
    }
    for (let k = 0; k < 9; k++) {
      const angle = k * 2.4;
      const span = Math.cos(angle) * size * .44;
      const lift = Math.sin(angle) * size * .23;
      for (let j = 0; j < size / 2; j++) {
        const f = 2 * j / size;
        const y = head - lift * f - size * .09 * Math.sin(f * Math.PI) + size * .12 * f * f;
        rect(u - bend + span * f, y, 2, 1 + Math.sin(f * Math.PI) * (j % 3 === 1 ? .05 : .10) * size, shade);
      }
    }
  }

  function car(u, v) {
    const ink = "#1e1339", red = "#ed274b", pink = "#ff8991";
    const bar = (dx, dy, width, height, color) => rect(u + dx, v + dy, width, height, color);
    bar(-28, 18, 57, 2, "#160d36");
    bar(-23, 16, 47, 5, "#160d36");
    for (let i = 0; i < 8; i++) {
      bar(-12 - i, i, 25 + i * 2, 1, i < 2 ? pink : red);
      if (i > 1) bar(-10 - i, i, 21 + i * 2, 1, i < 4 ? "#714379" : ink);
    }
    bar(-18, 7, 37, 2, red);
    bar(-22, 9, 45, 9, red);
    bar(-22, 11, 45, 5, ink);
    bar(-21, 17, 43, 2, "#881d51");
    bar(-18, 8, 37, 1, pink);
    bar(-6, 12, 13, 3, "#4d294a");
    bar(-4, 15, 9, 3, "#ffda9a");
    bar(-3, 16, 7, 1, "#993b68");
    for (const side of [-1, 1]) {
      const pair = (distance, y, span, depth, color) =>
        bar(distance * side - Math.floor(span / 2), y, span, depth, color);
      pair(19, 16, 7, 5, ink);
      pair(20, 6, 5, 2, red);
      pair(20, 6, 5, 1, pink);
      pair(17, 9, 9, 1, "#ffdc9a");
      pair(15, 12, 13, 3, "#ea1e55");
      pair(15, 12, 11, 2, "#ff9056");
      pair(15, 12, 9, 1, "#ffedd0");
      pair(16, 12, 1, 3, ink);
      pair(12, 12, 1, 3, ink);
      pair(13, 18, 5, 2, "#704071");
      pair(13, 19, 3, 1, ink);
    }
  }

  return t => {
    coast();
    const turn = Math.sin(t * .7);
    for (let d = 0; d < h - horizon; d++) {
      const y = horizon + d;
      const u = Math.floor(x + turn * d * .38);
      const half = 3 + Math.floor(d * 2.1);
      const phase = (36 / (d + 1) + t * .84) % 1;
      rect(u - half, y, 2 * half + 1, 1, d < 6 ? "#ac5180" : d < 17 ? "#653679" : "#372052");
      for (const side of [-1, 1]) {
        rect(u + side * half - d / 15, y, 1 + d / 7, 1, phase < .5 ? "#ff5770" : "#ffc598");
        if (phase < .42)
          rect(u + side * half * .4 - d / 20, y, 1 + d / 10, 1, "#ffcd92");
      }
    }
    for (let i = 12; i >= 0; i--) {
      const d = 12 / (i + 1 - (t * .84) % 1);
      if (d > 68) continue;
      for (const side of [-1, 1])
        palm(Math.round(x + side * (6 + 2.8 * d) + turn * d * .38),
          Math.round(horizon + d), 4 + d * 1.78, side);
    }
    car(x + Math.round(turn * 10), 57 + Math.round(.6 * Math.sin(t * 6)));
  };
}
