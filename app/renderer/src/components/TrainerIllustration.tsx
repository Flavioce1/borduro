/**
 * The home trainer as a flat drawing: shown while the 3D scene loads, and kept when it cannot run
 * (no WebGL). The same aero race bike and trainer as the 3D model, seen from the drive side:
 * a dark silhouette with a light edge, in the colors of the stage.
 */

/** A part of the silhouette: a line with a width, or a closed outline. */
type Part = { d: string; w?: number };

const REAR = { x: 230, y: 398 };
const FRONT = { x: 770, y: 398 };
const BB = { x: 448, y: 437 };

/** The frame, the cockpit and the saddle: every part that shares the black of the carbon. */
const CARBON: Part[] = [
  // Chainstays and dropped seatstays
  { d: `M${BB.x} ${BB.y}L${REAR.x} ${REAR.y}`, w: 11 },
  { d: `M391 243L${REAR.x} ${REAR.y}`, w: 8 },
  // Seat tube, with the curve that clears the wheel
  { d: "M382 165L461 433L435 441Q420 380 398 318L356 173Z" },
  // Top tube, down tube, head tube
  { d: "M372 169L660 143L672 171L370 187Z" },
  { d: "M670 194L694 219L464 443L440 418Z" },
  { d: "M680 139L656 147L676 222L703 211Z" },
  // Fork
  { d: `M681 215L703 210L${FRONT.x + 5} ${FRONT.y}L${FRONT.x - 5} ${FRONT.y}Z` },
  // Seatpost and saddle
  { d: "M359 170L379 165L346 57L328 62Z" },
  { d: "M262 36C290 28 350 34 404 40L406 47C370 52 330 57 300 53C285 50 268 46 262 36Z" },
  // Headset cover, stem, and the bar seen end-on
  { d: "M654 126L680 122L684 140L658 146Z" },
  { d: "M662 114L722 112", w: 17 },
  { d: "M716 111h16", w: 15 },
  // Drops, hood and lever
  { d: "M728 108C748 106 762 108 770 118C782 136 776 166 752 176L724 180", w: 11 },
  { d: "M758 110L778 104L786 88", w: 12 },
  { d: "M783 100C787 124 781 146 772 160", w: 5 },
  // Crank and pedal
  { d: `M${BB.x} ${BB.y}L524 490`, w: 11 },
  { d: "M506 492h38", w: 8 },
  // Rear derailleur
  { d: "M238 420L240 440L256 484", w: 7 },
];

const SPOKES = Array.from({ length: 24 }, (_, i) => {
  const angle = (i / 24) * Math.PI * 2 + 0.07;
  // Two-cross lacing: each spoke leaves the hub a little off the radius.
  const hub = angle + (i % 2 === 0 ? 0.9 : -0.9);
  return `M${(FRONT.x + 11 * Math.cos(hub)).toFixed(1)} ${(FRONT.y + 11 * Math.sin(hub)).toFixed(1)}L${(FRONT.x + 142 * Math.cos(angle)).toFixed(1)} ${(FRONT.y + 142 * Math.sin(angle)).toFixed(1)}`;
}).join("");

export function TrainerIllustration() {
  const ink = "var(--stage-ink)";
  const soft = "var(--stage-ink-soft)";
  const goldTone = "var(--stage-gold)";
  const carbon = "#0a110d";
  const shell = "#17291f";
  const outline = (grow: number) =>
    CARBON.map((part) =>
      part.w
        ? <path key={part.d} d={part.d} stroke="currentColor" strokeWidth={part.w + grow} />
        : <path key={part.d} d={part.d} fill="currentColor" stroke="currentColor" strokeWidth={grow} />,
    );
  return (
    <svg viewBox="0 0 1000 620" preserveAspectRatio="xMidYMid meet" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="500" cy="592" rx="420" ry="12" fill="#000" opacity="0.3" />

      {/* Trainer: legs, foot and guard in one shell, the flywheel where the rear wheel was */}
      <path d="M118 584h236" stroke={shell} strokeWidth="13" />
      <path d="M118 584h236" stroke={soft} strokeWidth="1.5" opacity="0.35" transform="translate(0 -7)" />
      <path d="M151.8 297.9A127 127 0 0 0 190 518L176 578H300L286 524L240 502L215.2 503A106 106 0 0 1 164.7 314.5Z" fill={shell} stroke={soft} strokeOpacity="0.4" strokeWidth="1.5" />
      <path d="M129.1 339.8A116.5 116.5 0 0 0 134.6 464.8" stroke={ink} strokeWidth="3" opacity="0.6" />
      <circle cx={REAR.x} cy={REAR.y} r="100" fill="#0e1913" stroke={soft} strokeOpacity="0.45" strokeWidth="1.5" />
      <circle cx={REAR.x} cy={REAR.y} r="92" stroke={goldTone} strokeWidth="2.5" />
      <g fill="#050d09" stroke={soft} strokeOpacity="0.3" strokeWidth="1.2">
        <path d="M278 372l34 8-10 44-34-22z" />
        <path d="M214 446l-26 24-32-32 36-20z" />
        <path d="M198 350l-10-34 46-12 0 40z" />
      </g>

      {/* Front wheel on its riser: tyre, deep rim, bladed spokes, rotor */}
      <rect x="689" y="566" width="162" height="24" rx="7" fill={shell} stroke={soft} strokeOpacity="0.35" strokeWidth="1.5" />
      <circle cx={FRONT.x} cy={FRONT.y} r="175.5" stroke={ink} strokeOpacity="0.4" strokeWidth="17.5" />
      <circle cx={FRONT.x} cy={FRONT.y} r="175.5" stroke="#070b09" strokeWidth="15" />
      <circle cx={FRONT.x} cy={FRONT.y} r="154.5" stroke="#141c17" strokeWidth="27" />
      <path d={SPOKES} stroke={ink} strokeWidth="1" opacity="0.28" />
      <circle cx={FRONT.x} cy={FRONT.y} r="40" stroke={ink} strokeWidth="4" opacity="0.4" />
      <circle cx={FRONT.x} cy={FRONT.y} r="10" fill={carbon} stroke={ink} strokeOpacity="0.5" strokeWidth="1.5" />

      {/* Cassette and chain */}
      <circle cx={REAR.x} cy={REAR.y} r="33" fill="#1b241e" stroke={ink} strokeOpacity="0.55" strokeWidth="2" />
      <circle cx={REAR.x} cy={REAR.y} r="23" stroke={ink} strokeWidth="1.2" opacity="0.35" />
      <circle cx={REAR.x} cy={REAR.y} r="14" stroke={ink} strokeWidth="1.2" opacity="0.35" />
      <path d={`M${BB.x} 378L233 379.5M${BB.x} 496L256 498`} stroke={ink} strokeWidth="2.6" opacity="0.5" strokeDasharray="5 2.2" />

      {/* The bike: a light edge first, the carbon over it */}
      <g color={ink} opacity="0.5">{outline(3.2)}</g>
      <g color={carbon}>{outline(0)}</g>
      <path d="M384 172L654 148" stroke={ink} strokeWidth="1.6" opacity="0.3" />
      <path d="M676 204L468 404" stroke={ink} strokeWidth="2.2" opacity="0.22" />

      {/* Chainring over the frame, derailleur pulleys, bar-end plug */}
      <circle cx={BB.x} cy={BB.y} r="59" fill={carbon} stroke={ink} strokeOpacity="0.6" strokeWidth="3.4" strokeDasharray="3.4 3.4" />
      <circle cx={BB.x} cy={BB.y} r="47" stroke={ink} strokeWidth="1.3" opacity="0.4" />
      <path d={`M${BB.x} ${BB.y}L524 490`} stroke={ink} strokeWidth="14.2" opacity="0.5" />
      <path d={`M${BB.x} ${BB.y}L524 490`} stroke={carbon} strokeWidth="11" />
      <circle cx={BB.x} cy={BB.y} r="10" fill={carbon} stroke={ink} strokeOpacity="0.55" strokeWidth="1.6" />
      <circle cx="238" cy="439" r="7" fill={carbon} stroke={ink} strokeOpacity="0.5" strokeWidth="1.4" />
      <circle cx="256" cy="484" r="9" fill={carbon} stroke={ink} strokeOpacity="0.5" strokeWidth="1.4" />
      <circle cx="724" cy="180" r="5.5" fill="var(--stage-top)" stroke={ink} strokeOpacity="0.5" strokeWidth="1.2" />
    </svg>
  );
}
