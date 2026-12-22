export function metro({ w, h, x, rect, sky, random, layer }) {
  const pink = ['#472047', '#c22c86', '#ff62be', '#ffc2dc'];
  const cyan = ['#163845', '#206078', '#3bf1ed', '#bbf5e8'];
  const amber = ['#402944', '#8a4960', '#e08b74', '#ffd5a0'];
  const river = 76;
  const rail = 62;

  function sign(left, top, width, glyphs, colors) {
    const height = glyphs.length * 5 + 2;
    rect(left - 1, top - 1, width + 2, height + 2, colors[0]);
    rect(left, top, width, height, colors[1]);
    rect(left + 1, top + 1, width - 2, height - 2, '#1c152d');
    for (const [index, glyph] of glyphs.entries()) {
      for (const [row, dots] of glyph.entries()) {
        for (let column = 0; column < dots.length; column++) {
          if (dots[column] === '#') {
            rect(left + 2 + column, top + 2 + index * 5 + row, 1, 1, colors[3]);
          }
        }
      }
    }
  }

  const city = layer(() => {
    const next = random(4506);
    sky('#090e2a', '#281d51', '#963f80', '#ec7297', '#271e36');
    for (let i = 0; i < 28; i++) {
      rect(next() * w, 3 + next() * 22, 1, 1, i % 8 === 0 ? '#5e4c70' : '#2e2948');
    }
    for (let i = 0; i < 12; i++) {
      const cloudX = Math.floor(next() * w);
      const cloudY = 14 + Math.floor(next() * 28);
      rect(cloudX, cloudY, 8 + next() * 31, 1, '#82458255');
      rect(cloudX + 7, cloudY + 1, 12 + next() * 29, 1, '#be5e9e44');
    }
    for (let left = -8; left < w; ) {
      const size = 6 + Math.floor(next() * 12);
      const top = 37 + Math.floor(next() * 20);
      rect(left + 2, top - 2, size - 4, 2, '#2e253d');
      rect(left, top, size, river - top, '#241f36');
      for (let y = top + 3; y < river - 6; y += 3) {
        rect(left + 2 + next() * (size - 4), y, 1 + next() * 2, 1, '#46344c');
      }
      left += size + 1;
    }

    const facades = ['#191c34', '#211c36', '#191d32', '#201931'];
    const windows = ['#282b48', '#37354e', '#69547f', '#c28899', '#ffd8a2', '#72dbe6'];
    function tower(offset, top, width, detail, trim) {
      const left = x + offset;
      rect(left + 3, top - 3, width - 6, 4, '#1c1a32');
      rect(left + 3, top - 3, width - 7, 1, '#41324f');
      rect(left, top, width, river - top, facades[detail]);
      rect(left, top, width, 1, '#47334e');
      rect(left + width - 4, top + 1, 4, river - top - 1, '#14172d');
      rect(left, top + 1, 1, river - top - 1, '#392c44');
      for (let row = top + 4; row < river - 2; row += 4) {
        for (let col = left + 2; col < left + width - 4; col += 4) {
          const light = next();
          const ink = windows[Math.floor(light ** 2 * windows.length)];
          rect(col, row, detail % 2 === 0 ? 2 : 3, 1, ink);
          rect(col, row + 1, 1, 1, '#13172f');
        }
      }
      rect(left + 1, top + 1, width - 6, 1, trim[1]);
      rect(left + 1, top + 1, Math.floor(width / 2), 1, trim[2]);
    }

    tower(49, 31, 17, 1, amber);
    tower(-64, 39, 20, 3, pink);
    tower(27, 24, 19, 0, cyan);
    tower(-18, 32, 20, 2, amber);
    tower(-47, 26, 18, 0, cyan);
    tower(2, 21, 20, 1, pink);

    // A tapered observation tower, with ring lights and an exposed mast.
    rect(x + 7, 18, 10, 3, pink[1]);
    rect(x + 8, 17, 8, 1, pink[2]);
    rect(x + 9, 15, 6, 2, '#3a2945');
    rect(x + 11, 7, 2, 8, '#55435e');
    rect(x + 11, 10, 1, 5, '#94637e');
    rect(x + 3, 21, 18, 1, pink[3]);
    rect(x + 5, 22, 14, 1, pink[2]);
    rect(x + 7, 25, 10, 2, '#5d2f59');
    rect(x + 8, 25, 8, 1, '#c15488');
    rect(x + 6, 28, 1, 24, '#653957');
    rect(x + 17, 28, 1, 24, '#512c4c');
    rect(x + 25, 18, 1, 12, '#493950');
    rect(x + 23, 21, 5, 1, '#493950');
    rect(x + 23, 24, 4, 1, '#302640');

    const east = ['.#.', '###', '.#.', '#.#'];
    const light = ['#.#', '.#.', '###', '#.#'];
    const station = ['###', '.#.', '###', '#.#'];
    sign(x - 35, 36, 7, [east, light, station], cyan);
    sign(x + 43, 35, 7, [light, east], pink);
    sign(x - 53, 45, 7, [station, light], amber);

    // Street canopies and their thin strips of fluorescent light.
    for (let offset = -65; offset < 72; offset += 13) {
      const y = 55 - Math.floor(next() * 5);
      const colors = [cyan, pink, amber][Math.floor(next() * 3)];
      rect(x + offset, y - 1, 12, 8, '#18172e');
      rect(x + offset, y, 12, 2, colors[0]);
      rect(x + offset + 1, y, 9, 1, colors[2]);
      rect(x + offset + 2, y + 3, 3, 2, colors[1]);
      rect(x + offset + 7, y + 3, 2, 2, colors[1]);
    }
    rect(0, river, w, h - river, '#11162d');
    for (let i = 0; i < w * 1.2; i++) {
      const y = river + Math.floor(next() * (h - river));
      rect(next() * w, y, 1 + Math.floor(next() * 8), 1, i % 5 ? '#1a2039' : '#24243f');
    }
  });

  const viaduct = layer(() => {
    const next = random(5547);
    rect(0, rail - 2, w, 1, '#686079');
    rect(0, rail - 1, w, 1, '#201d34');
    rect(0, rail, w, 2, '#32314c');
    rect(0, rail + 2, w, 1, '#62617a');
    rect(0, rail + 3, w, 2, '#201e36');
    rect(0, rail + 5, w, 1, '#100f23');
    for (let left = (x - 21) % 30 - 30; left < w; left += 30) {
      rect(left - 2, rail + 5, 9, 2, '#1a1b32');
      rect(left, rail + 7, 5, 8, '#202238');
      rect(left, rail + 7, 1, 7, '#383147');
      rect(left + 4, rail + 8, 2, 6, '#12162c');
    }
    for (let left = 0; left < w; left += 4) {
      rect(left, rail, 1, 1, '#564761');
    }
    rect(0, river - 1, w, 1, '#362940');
    for (let i = 0; i < w / 6; i++) {
      const position = Math.floor(next() * w);
      const colors = [amber, cyan, pink][Math.floor(next() * 3)];
      rect(position, river - 2, 2, 1, colors[1]);
      if (i % 4 === 0) rect(position, river - 2, 1, 1, colors[3]);
    }
  });

  const ripples = [];
  const next = random(9032);
  for (const [offset, colors] of [[-51, amber], [-32, cyan], [-7, amber], [9, pink], [33, cyan], [46, pink]]) {
    for (let i = 0; i < 14; i++) {
      const row = Math.floor(next() * (h - river));
      const left = x + offset + Math.floor((next() - 0.5) * (5 + row / 2));
      ripples.push({ left, row, width: 1 + Math.floor(next() * 6), phase: next() * 8, colors });
    }
  }

  const head = w + 18;
  const carWidth = 29;
  const cars = 4;
  const travel = head + cars * (carWidth + 2) + 18;
  const cadence = travel / 37 + 2.2;
  function train(t) {
    const front = Math.floor(head - (t % cadence) * 37);
    const top = rail - 10;
    for (let i = 0; i < cars; i++) {
      const left = front + i * (carWidth + 2);
      if (left + carWidth < 0 || left >= w) continue;
      rect(left + 2, top, carWidth - 4, 1, '#82798d');
      rect(left + 1, top + 1, carWidth - 2, 1, '#4b4965');
      rect(left, top + 2, carWidth, 6, '#2a3049');
      rect(left + 1, top + 2, carWidth - 2, 1, '#a2a0aa');
      rect(left, top + 6, carWidth, 1, '#6696a3');
      rect(left + 1, top + 7, carWidth - 2, 1, '#9c8790');
      rect(left + 3, top + 8, 4, 1, '#181529');
      rect(left + carWidth - 8, top + 8, 4, 1, '#181529');
      for (let window = 0; window < 4; window++) {
        const side = left + 4 + window * 6;
        rect(side, top + 3, 4, 3, '#392c47');
        rect(side, top + 3, 3, 2, (window + i) % 3 === 0 ? '#e59878' : '#ffd4a2');
        rect(side + 1, top + 4, 1, 1, '#b68175');
      }
      if (i === 0) {
        rect(left, top + 3, 2, 2, '#8fc2c1');
        rect(left - 1, top + 6, 2, 1, '#fff0c4');
      }
      if (i === cars - 1) rect(left + carWidth - 1, top + 6, 1, 1, '#f47399');
    }
  }

  return t => {
    city();
    for (const { left, row, width, phase, colors } of ripples) {
      const wave = Math.sin(t * 2.2 + phase);
      if (wave > -0.45) {
        const color = row < 4 && wave > 0.64 ? colors[1] : colors[0];
        rect(left + Math.round(wave * 2), river + row, width, 1, color);
      }
    }
    if ((t + 0.7) % 2.4 < 0.36) {
      rect(x + 10, 7, 4, 2, '#68364d');
      rect(x + 11, 7, 2, 1, '#ff8a9b');
    }
    if (t % 3.1 < 0.6) rect(x + 25, 18, 1, 1, '#c2698a');
    train(t + (w - x + 22) / 37);
    viaduct();
  };
}
