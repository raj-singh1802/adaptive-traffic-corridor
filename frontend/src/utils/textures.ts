import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from "three";

/** Small repeatable pseudo-random generator, so the city looks the same on every load. */
export function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** Every texture is painted here on a canvas: nothing is downloaded. */
export function paint(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function asphaltTexture(): CanvasTexture {
  const random = seeded(7);
  const texture = paint(256, 256, (c) => {
    c.fillStyle = "#8d8a96";
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5000; i++) {
      const tone = 105 + Math.floor(random() * 80);
      c.fillStyle = `rgb(${tone},${tone - 3},${tone + 8})`;
      c.fillRect(random() * 256, random() * 256, 2, 2);
    }
  });
  texture.wrapS = texture.wrapT = RepeatWrapping;
  return texture;
}

/** Soft round blob used for light pools, signal halos and vehicle shadows. */
export function glowTexture(): CanvasTexture {
  return paint(128, 128, (c) => {
    const gradient = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.45, "rgba(255,255,255,0.45)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = gradient;
    c.fillRect(0, 0, 128, 128);
  });
}

export function windowTexture(seed: number): CanvasTexture {
  const random = seeded(seed);
  return paint(128, 256, (c) => {
    c.fillStyle = "#000000";
    c.fillRect(0, 0, 128, 256);
    for (let y = 10; y < 220; y += 22) {
      for (let x = 8; x < 120; x += 20) {
        const lit = random();
        c.fillStyle = lit > 0.55 ? (lit > 0.9 ? "#9fd4ff" : "#ffc979") : "#141026";
        c.fillRect(x, y, 13, 14);
      }
    }
    // shop front
    c.fillStyle = "#ff9d5c";
    c.fillRect(6, 232, 116, 20);
  });
}

export function textTexture(text: string, background: string, color: string, width = 512, height = 128): CanvasTexture {
  return paint(width, height, (c) => {
    c.fillStyle = background;
    c.fillRect(0, 0, width, height);
    c.strokeStyle = color;
    c.lineWidth = 6;
    c.strokeRect(8, 8, width - 16, height - 16);
    c.fillStyle = color;
    let size = Math.floor(height * 0.5);
    do {
      c.font = `bold ${size--}px system-ui, sans-serif`;
    } while (c.measureText(text).width > width - 40);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, width / 2, height / 2 + 2);
  });
}
