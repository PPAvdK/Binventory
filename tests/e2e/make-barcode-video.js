// Renders an EAN-13 barcode and turns it into a .y4m video that Chromium can
// use as a fake camera (--use-file-for-fake-video-capture).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

function ean13Bits(code) {
  const d = code.split('').map(Number);
  let bits = '101';
  for (let i = 1; i <= 6; i++) bits += (PARITY[d[0]][i - 1] === 'L' ? L : G)[d[i]];
  bits += '01010';
  for (let i = 7; i <= 12; i++) bits += R[d[i]];
  return bits + '101';
}

function makeVideo(code, outFile) {
  const W = 640, H = 480, module = 4;
  const bits = ean13Bits(code);
  const barW = bits.length * module;
  const x0 = Math.floor((W - barW) / 2), y0 = 140, y1 = 340;
  const px = Buffer.alloc(W * H * 3, 255);
  for (let y = y0; y < y1; y++) {
    for (let b = 0; b < bits.length; b++) {
      if (bits[b] !== '1') continue;
      for (let m = 0; m < module; m++) px.fill(0, ((y * W) + x0 + b * module + m) * 3, ((y * W) + x0 + b * module + m) * 3 + 3);
    }
  }
  const ppm = outFile.replace(/\.y4m$/, '.ppm');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(ppm, Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`), px]));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', ppm, '-t', '2', '-r', '15', '-pix_fmt', 'yuv420p', outFile]);
  return outFile;
}

// A "phone photo" of the barcode: large, slightly rotated, blurred and noisy.
function makePhoto(code, outFile) {
  const ppm = outFile.replace(/\.jpg$/, '.ppm');
  makeVideo(code, outFile.replace(/\.jpg$/, '.y4m'));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', ppm, '-vf',
    'scale=2400:1800,rotate=0.08:fillcolor=white,gblur=sigma=1.5,noise=alls=12:allf=t', '-q:v', '4', outFile]);
  return outFile;
}

// A photo without any barcode in it.
function makeBlankPhoto(outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xC8A070:s=1600x1200', '-frames:v', '1', outFile]);
  return outFile;
}

module.exports = { makeVideo, makePhoto, makeBlankPhoto, ean13Bits };

if (require.main === module) {
  console.log(makeVideo(process.argv[2] || '5000112637922', process.argv[3] || path.join(__dirname, '.cache', 'barcode.y4m')));
}
