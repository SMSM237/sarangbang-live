// Byte-mode QR, versions 3–6, error correction L (ISO/IEC 18004).
const versions = [
  { size: 29, data: 55, parity: 15, blocks: 1 },
  { size: 33, data: 80, parity: 20, blocks: 1 },
  { size: 37, data: 108, parity: 26, blocks: 1 },
  { size: 41, data: 136, parity: 18, blocks: 2 },
];

function multiply(left, right) {
  let result = 0;
  while (right) {
    if (right & 1) result ^= left;
    left <<= 1;
    if (left & 256) left ^= 285;
    right >>= 1;
  }
  return result;
}

function parityFor(data, length) {
  let polynomial = [1];
  let root = 1;
  for (let index = 0; index < length; index += 1) {
    const next = new Array(polynomial.length + 1).fill(0);
    polynomial.forEach((term, degree) => {
      next[degree] ^= term;
      next[degree + 1] ^= multiply(term, root);
    });
    polynomial = next;
    root = multiply(root, 2);
  }
  const work = [...data, ...new Array(length).fill(0)];
  for (let index = 0; index < data.length; index += 1) {
    const factor = work[index];
    polynomial.forEach((term, offset) => { work[index + offset] ^= multiply(term, factor); });
  }
  return work.slice(data.length);
}

function encode(bytes, version) {
  const bits = [];
  const add = (value, width) => {
    for (let bit = width - 1; bit >= 0; bit -= 1) bits.push((value >> bit) & 1);
  };
  add(4, 4);
  add(bytes.length, 8);
  for (const byte of bytes) add(byte, 8);
  add(0, 4);
  const data = [];
  for (let offset = 0; offset < bits.length; offset += 8) {
    data.push(bits.slice(offset, offset + 8).reduce((value, bit) => value * 2 + bit, 0));
  }
  for (let pad = 0; data.length < version.data; pad += 1) data.push(pad % 2 ? 17 : 236);
  const blockLength = version.data / version.blocks;
  const blocks = Array.from({ length: version.blocks }, (_, index) => data.slice(index * blockLength, (index + 1) * blockLength));
  const parities = blocks.map((block) => parityFor(block, version.parity));
  const interleave = (parts) => parts[0].flatMap((_, index) => parts.map((part) => part[index]));
  return [...interleave(blocks), ...interleave(parities)];
}

const masks = [
  (row, col) => (row + col) % 2 === 0,
  (row) => row % 2 === 0,
  (_, col) => col % 3 === 0,
  (row, col) => (row + col) % 3 === 0,
  (row, col) => (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0,
  (row, col) => ((row * col) % 2) + ((row * col) % 3) === 0,
  (row, col) => (((row * col) % 2) + ((row * col) % 3)) % 2 === 0,
  (row, col) => (((row + col) % 2) + ((row * col) % 3)) % 2 === 0,
];

function matrixFor(size, words, mask) {
  const grid = Array.from({ length: size }, () => new Array(size).fill(null));
  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let row = -1; row <= 7; row += 1) {
      for (let col = -1; col <= 7; col += 1) {
        if (grid[top + row]?.[left + col] !== null) continue;
        const distance = Math.max(Math.abs(row - 3), Math.abs(col - 3));
        grid[top + row][left + col] = distance === 3 || distance <= 1;
      }
    }
  }
  const center = size - 7;
  for (let row = -2; row <= 2; row += 1) {
    for (let col = -2; col <= 2; col += 1) {
      const ring = Math.max(Math.abs(row), Math.abs(col));
      grid[center + row][center + col] = ring !== 1;
    }
  }
  for (let index = 8; index < size - 8; index += 1) {
    grid[6][index] = index % 2 === 0;
    grid[index][6] = index % 2 === 0;
  }
  const format = 8 | mask;
  let remainder = format << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((remainder >> bit) & 1) remainder ^= 0x537 << (bit - 10);
  }
  const encoded = ((format << 10) | remainder) ^ 0x5412;
  for (let bit = 0; bit < 15; bit += 1) {
    const dark = Boolean((encoded >> bit) & 1);
    const row = bit < 6 ? bit : bit < 8 ? bit + 1 : size - 15 + bit;
    const col = bit < 8 ? size - bit - 1 : bit === 8 ? 7 : 14 - bit;
    grid[row][8] = dark;
    grid[8][col] = dark;
  }
  grid[size - 8][8] = true;
  let index = 0;
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right -= 1;
    for (let offset = 0; offset < size; offset += 1) {
      const row = upward ? size - offset - 1 : offset;
      for (const col of [right, right - 1]) {
        if (grid[row][col] !== null) continue;
        const bit = Boolean(((words[index >> 3] ?? 0) >> (7 - (index % 8))) & 1);
        grid[row][col] = bit !== masks[mask](row, col);
        index += 1;
      }
    }
    upward = !upward;
  }
  return grid;
}

function score(grid) {
  let penalty = 0;
  let dark = 0;
  const size = grid.length;
  const lines = [...grid, ...grid[0].map((_, index) => grid.map((row) => row[index]))];
  for (const line of lines) {
    let run = 1;
    for (let index = 1; index <= line.length; index += 1) {
      if (line[index] === line[index - 1]) run += 1;
      else {
        if (run >= 5) penalty += run - 2;
        run = 1;
      }
    }
    const sequence = line.map(Number).join('');
    penalty += 40 * (sequence.match(/10111010000|00001011101/g)?.length ?? 0);
  }
  grid.forEach((row, y) => row.forEach((value, x) => {
    if (value) dark += 1;
    if (value === row[x + 1] && value === grid[y + 1]?.[x] && value === grid[y + 1]?.[x + 1]) penalty += 3;
  }));
  return penalty + 10 * Math.floor(Math.abs(dark * 100 / (size * size) - 50) / 5);
}

export function qrMatrix(value) {
  const bytes = new TextEncoder().encode(value);
  const version = versions.find(({ data }) => bytes.length <= data - 2);
  if (!version) throw new Error('QR 주소가 너무 깁니다.');
  const words = encode(bytes, version);
  let best;
  let bestScore = Infinity;
  for (let mask = 0; mask < masks.length; mask += 1) {
    const matrix = matrixFor(version.size, words, mask);
    const penalty = score(matrix);
    if (penalty < bestScore) {
      best = matrix;
      bestScore = penalty;
    }
  }
  return best;
}

export function paintQr(canvas, value) {
  const matrix = qrMatrix(value);
  const pixels = 12;
  canvas.width = canvas.height = (matrix.length + 8) * pixels;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  matrix.forEach((row, y) => row.forEach((black, x) => {
    if (black) context.fillRect((x + 4) * pixels, (y + 4) * pixels, pixels, pixels);
  }));
}
