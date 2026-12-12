// Draws the shareable Wrapped image (1080×1920, story-sized) on a canvas.
import type { Wrapped } from "./crew";

const W = 1080;
const H = 1920;
const INK = "#15120e";
const PAPER = "#f6f1e8";
const BRASS = "#d4a159";
const MUTED = "#a99d8c";

export async function renderWrappedCard(w: Wrapped, name: string, crewNames: string[]): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  try {
    await Promise.all([document.fonts.load("600 120px Fraunces"), document.fonts.load("500 40px Geist")]);
  } catch {
    // fall back to system fonts
  }
  const serif = (size: number, weight = 600) => `${weight} ${size}px Fraunces, Georgia, serif`;
  const sans = (size: number, weight = 500) => `${weight} ${size}px Geist, system-ui, sans-serif`;

  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.8, 260, 0, W * 0.8, 260, 900);
  glow.addColorStop(0, "rgba(212,161,89,0.28)");
  glow.addColorStop(1, "rgba(212,161,89,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  let y = 200;
  ctx.fillStyle = BRASS;
  ctx.font = sans(34, 600);
  ctx.fillText(`BARHUDKING WRAPPED · ${w.year}`, 90, y);
  y += 120;
  ctx.fillStyle = PAPER;
  ctx.font = serif(96);
  ctx.fillText(`${name.split(" ")[0]}’s year`, 90, y);
  y += 100;
  ctx.fillText("in Bangalore nights", 90, y);

  const stat = (value: string, label: string) => {
    y += 190;
    ctx.fillStyle = PAPER;
    ctx.font = serif(150);
    ctx.fillText(value, 90, y);
    ctx.fillStyle = MUTED;
    ctx.font = sans(40);
    ctx.fillText(label, 90, y + 62);
    y += 60;
  };
  stat(String(w.outings), w.outings === 1 ? "night out" : "nights out");
  stat(String(w.places), w.places === 1 ? "place" : "different places");
  if (w.parties) stat(String(w.parties), w.parties === 1 ? "plan with the crew" : "plans with the crew");

  y += 120;
  const line = (label: string, value: string) => {
    ctx.fillStyle = MUTED;
    ctx.font = sans(34, 600);
    ctx.fillText(label.toUpperCase(), 90, y);
    ctx.fillStyle = PAPER;
    ctx.font = serif(64);
    ctx.fillText(value.length > 26 ? `${value.slice(0, 25)}…` : value, 90, y + 76);
    y += 170;
  };
  if (w.topPlace) line("Your spot", w.topPlace.place.name);
  if (w.topArea) line("Your neighbourhood", w.topArea.name);
  if (crewNames.length) line("Your crew", crewNames.slice(0, 3).join(", "));

  ctx.fillStyle = BRASS;
  ctx.font = sans(36, 600);
  ctx.fillText("barhudking · plan your next night out", 90, H - 110);

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.92));
}
