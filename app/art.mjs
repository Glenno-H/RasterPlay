export function landscape(canvas) {
  if (!canvas.clientHeight) return;
  let h = 92,
    w = Math.round((h * canvas.clientWidth) / canvas.clientHeight),
    sx = Math.floor(w * 0.765),
    sy = 42;
  canvas.width = w;
  canvas.height = h;
  let c = canvas.getContext("2d"),
    seed = 111381,
    r = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  function rect(x, y, ww, hh, col) {
    c.fillStyle = col;
    c.fillRect(Math.floor(x), Math.floor(y), Math.floor(ww), Math.floor(hh));
  }
  let sky = c.createLinearGradient(0, 0, 0, 69);
  ["#21184e", "#583489", "#a14a9b", "#f7698b", "#ffad75"].forEach((t, i) =>
    sky.addColorStop(i / 4, t),
  );
  rect(0, 0, w, h, sky);
  for (let i = 0; i < w * 0.23; i++) {
    let x = r() * w,
      y = r() * 37;
    rect(x, y, 1, 1, "#ffeefbbf");
    if (i % 14 === 1) {
      rect(x - 1, y, 3, 1, "#ffeefb99");
      rect(x, y - 1, 1, 3, "#ffeefb99");
    }
  }
  for (let i = 0; i < 42; i++) {
    let x = r() * w,
      y = r() * 39 + 11;
    for (let j = 0; j < 6; j++)
      rect(x + r() * 15, y + r() * 4, 3 + r() * 24, 1, "#ff82a336");
  }
  for (let y = -24; y < 24; y++) {
    let dy = Math.round(Math.sqrt(24 * 24 - y * y));
    if (y < 2 || ![3, 8, 12, 15, 17, 19, 20, 22].includes(y))
      rect(
        sx - dy,
        sy + y,
        2 * dy,
        1,
        y < -6 ? "#ffedab" : y < 4 ? "#ffcf81" : "#ff9c71",
      );
  }
  function ridge(points, col, rim) {
    let offset = 0;
    for (let x = 0; x < w; x++) {
      let i = 1;
      while (i < points.length - 1 && points[i][0] * w < x) i++;
      let [a, b] = points[i - 1],
        [u, v] = points[i];
      offset = offset * 0.85 + r() * 1.9 - 0.95;
      let y = b + ((v - b) * (x / w - a)) / (u - a) + offset;
      rect(x, y, 1, 74 - y, col);
      if (v > b && x % 3) rect(x, y, 1, 1 + r() * 3, rim);
    }
  }
  ridge(
    [
      [0, 60],
      [0.41, 33],
      [0.54, 48],
      [0.62, 36],
      [0.69, 54],
      [0.72, 51],
      [0.77, 62],
      [0.84, 44],
      [0.87, 49],
      [0.96, 29],
      [1, 42],
    ],
    "#814088",
    "#ba548d",
  );
  ridge(
    [
      [0, 45],
      [0.32, 40],
      [0.47, 59],
      [0.58, 45],
      [0.65, 55],
      [0.69, 64],
      [0.74, 66],
      [0.79, 62],
      [0.87, 51],
      [0.91, 48],
      [1, 34],
    ],
    "#4e337e",
    "#77418b",
  );
  rect(0, 68, w, 24, "#633d91");
  for (let j = 0; j < 24; j++) {
    rect(sx - 42 - r() * 10, 68 + j, 84 + r() * 11, 1, "#aa5095");
    for (let k = 0; k < 13; k++)
      rect(
        sx + (r() - 0.5) * (24 + j) - 5,
        68 + j,
        r() * 12 + 1,
        1,
        r() > 0.42 ? "#ff9c75" : "#df5888",
      );
    for (let k = 0; k < 10; k++)
      rect(w * r(), 68 + j, r() * 17, 1, "#44256b99");
  }
  function fir(x, y, n, col) {
    rect(x, y - n, 1, n, col);
    for (let j = 2; j < n - 1; j++) {
      let z = Math.ceil(j * 0.19 * r() + j * 0.087);
      rect(x - z, y - n + j, z * 2 + 1, 1, col);
    }
  }
  for (let x = 0; x < w; x++) {
    let dist = Math.abs(x - sx) / w,
      y = 78 - Math.pow(dist * 3, 1.05) * 34 + Math.sin(x / 15) * 1.8;
    if (dist < 0.098) continue;
    rect(x, y, 1, Math.min(96, 105 - y), "#292253");
    if (r() < 0.24) fir(x, y + 1, r() * 10 + 3, "#292253");
  }
  for (let x = 0; x < w; x++) {
    let dist = Math.abs(x - sx) / w,
      y = 96 - dist * 97 + 3 * Math.sin(x / 19);
    if (dist < 0.083) continue;
    rect(x, y, 1, 97 - y, "#16142b");
    if (r() < 0.3)
      fir(x, y + 1, (r() * 18 + 6) * Math.min(1, dist * 4), "#16142b");
  }
  for (let i = 0; i < 12; i++) {
    let x = w * (0.94 + r() * 0.065);
    fir(x, 84, 32 + r() * 42, "#131229");
  }
}
