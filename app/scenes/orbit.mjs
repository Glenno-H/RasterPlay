// A ringed gas giant and a courier skimming the surface of its moon.
export function orbit({ w, h, x, rect, sky, random, layer }) {
  const r = random(1775);
  const cx = x + 4, cy = 34;
  const stars = Array.from({length: w}, () => [r() * w, r() * 76, r() * 6.28]);
  const space = layer(() => {
    sky("#0d1235", "#272461", "#6c3c92", "#f57493", "#feb577");
    for (let i = 0; i < w * 4; i++) {
      const u = r() * w;
      const v = 44 + 17 * Math.sin(4 * u / w) + (r() + r() - 1) * 23;
      rect(u, v, 1 + r() * 9, 1 + r() * 2, r() < .55 ? "#f879ce12" : "#57eaff0e");
    }
    for (const [u, v, phase] of stars) rect(u, v, 1, 1, phase > 4 ? "#fff3ecaa" : "#acc8fa77");
    for (let i = 0; i < 4; i++) {
      const u = cx + [-60, -91, 50, 7][i];
      const v = [29, 9, 49, 70][i];
      const size = [7, 3, 4, 2][i];
      for (let y = -size; y <= size; y++) {
        const rx = Math.round(Math.sqrt(size * size - y * y));
        rect(u - rx, v + y, rx * 2 + 1, 1, "#e3e6fe");
        rect(u - rx + 1, v + y, 2 * rx, 1, "#948fe0");
        rect(u - rx + 2, v + y, Math.max(0, 2 * rx - 1), 1, "#543f97");
      }
    }
    // Elliptical rings, tilted through the image and split at the equator.
    function rings(front) {
      for (let i = -62; i <= 62; i++) {
        for (let j = -13; j <= 13; j++) {
          if ((j >= 0) !== front) continue;
          const radius = Math.sqrt(i * i + j * j * 27);
          if (radius < 36 || radius > 62 || (radius > 51 && radius < 54)) continue;
          const shade = radius < 40 ? "#ff9f8777" : radius < 44 ? "#faa899" :
            radius < 48 ? "#ffe5b2" : radius < 51 ? "#ffc79f" : radius < 58 ? "#dc8fbe" : "#f7acc877";
          rect(cx + i, cy + j - i * .33, 1, 1, shade);
        }
      }
    }
    rings(false);
    const bands = [
      ["#fffad2","#ffe096","#ffb265","#f87661","#d74869","#9e376c","#562d6d"],
      ["#fff4c0","#ffc679","#ff9465","#f66055","#bd395d","#782863","#402765"],
    ];
    for (let j = -26; j <= 26; j++) {
      for (let i = -26; i <= 26; i++) {
        const d = i * i + j * j;
        if (d > 26 * 26) continue;
        const z = Math.sqrt(26 * 26 - d);
        const level = Math.round(j + i * .33 - z * .17 + Math.sin(i / 5 + j / 2) * .5);
        const stripe = (level + 39) % 13;
        const palette = bands[stripe < 3 || stripe === 5 || stripe === 10 ? 1 : 0];
        const light = Math.round((24 + i * .8 + j * .75 - z * .36) / 7);
        const color = d > 610 && i + j < 0 ? "#fff8c7" : palette[Math.max(0, Math.min(6, light))];
        rect(cx + i, cy + j, 1, 1, color);
      }
    }
    rings(true);
  });
  const ridge = (base, height, color, edge, speed) => {
    const map = layer(() => {
      let noise = 0;
      for (let u = 0; u < w; u++) {
        noise = .82 * noise + (r() - .5) * 3;
        const a = Math.PI * 2 * u / w;
        const v = Math.round(base - height * Math.abs(.58 * Math.sin(5 * a) + .4 * Math.sin(11 * a)) + noise);
        rect(u, v, 1, h - v, color);
        if (r() > .45) rect(u, v, 1, 1 + r() * 2, edge);
      }
    });
    return t => {
      const shift = Math.floor(t * speed) % w;
      map(-shift, 0);
      map(w - shift, 0);
    };
  };
  const far = ridge(80, 14, "#67387f", "#be5189", 3);
  const near = ridge(91, 17, "#221d50", "#472775", 10);

  const hull = [
    "      rr",
    "      wrrr",
    "      wwwwrr          aaaaa",
    "       fffffrr     aaacccccaa",
    "   rr  wffffffw  aadbcccccccca",
    "  frraafffffffffwwwwaaadddddddaaa",
    "  dddawwwwwwwwwwwwwwwwwwwwwwwwwwwaa",
    " bbbbaaffffffffffffffffffffffffffffwwa",
    " ddddaaarrrrrrrrrrrrrrrrrrrrrrrrrrrrrraa",
    " ddddaaaaaaddddddddddddddddddddddddaa",
    " bbbbaadddwwwfffffffwwwwaaaaaaaa",
    "  aaadddwwffffffaaaa",
    "        ffffraaa",
    "      wffrraa",
    "     wrrra",
    "     rra",
  ];
  const colors = {r:"#ff5346",w:"#fffad7",f:"#d3d1f0",a:"#252148",d:"#5d538e",c:"#57def3",b:"#247bab"};
  return t => {
    space();
    for (let i = 0; i < stars.length; i += 9) {
      const [u, v, phase] = stars[i];
      if (Math.hypot(u - cx, v - cy) < 31 || Math.sin(phase + t * 2) < .64) continue;
      rect(u - 1, v, 3, 1, "#fff7e8af");
      rect(u, v - 1, 1, 3, "#fff7e8af");
    }
    far(t);
    const left = x - 42 + Math.floor(11 * Math.sin(t * .73));
    const top = Math.floor(53 + 3 * Math.sin(t * 1.3));
    for (let j = -3; j <= 3; j++) {
      const len = Math.floor(25 - 6 * Math.abs(j) + 3 * Math.sin(j + t * 18));
      rect(left - len, top + 8 + j, len + 2, 1, "#62f8ff70");
      rect(left - len * .7, top + 8 + j, len * .7 + 2, 1, "#5feaff");
      if (Math.abs(j) < 2) rect(left - len * .44, top + 8 + j, len * .44 + 2, 1, "#f3fffd");
    }
    hull.forEach((row, j) => {
      for (let i = 0; i < row.length; i++)
        if (row[i] !== " ") rect(left + i, top + j, 1, 1, colors[row[i]]);
    });
    rect(left + 23, top + 3, 3, 1, "#fffde7");
    near(t);
  };
}
