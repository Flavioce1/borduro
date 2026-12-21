import { useId } from "react";

/** Drive-side view used during loading and on machines without WebGL. */
const spokes = Array.from({ length: 24 }, (_, i) => {
  const rim = i * Math.PI / 12;
  const flange = rim + (i % 4 < 2 ? 1 : -1) * Math.PI / 3;
  return `M${12 * Math.cos(flange)} ${12 * Math.sin(flange)}L${132 * Math.cos(rim)} ${132 * Math.sin(rim)}`;
}).join("");

export function TrainerIllustration() {
  const id = useId();
  const carbon = "#25282c";
  const pearl = "#f4f2e9";
  const ink = "var(--stage-ink)";
  const steel = "var(--stage-ink-soft)";
  const rubber = "#0b100f";
  const shell = "#243d33";
  return (
    <svg viewBox="32 124 1060 680" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="488" y1="0" x2="568" y2="0">
          <stop stopColor={carbon} />
          <stop offset=".75" stopColor={pearl} />
          <stop offset=".76" stopColor="#c79949" />
          <stop offset=".79" stopColor="#c79949" />
          <stop offset=".8" stopColor={pearl} />
        </linearGradient>
        <linearGradient id={id + "-down"} href={"#" + id} x1="612" y1="413" x2="663" y2="346" />
        <linearGradient id={id + "-fork"} href={"#" + id} x1="770" y1="405" x2="739" y2="333" />
        <g id={id + "-bottle"}>
          <path d="M-17 0V-54L-14 -64L-17 -70V-82H17V-70L14 -64L17 -54V0Z" fill="#141619" stroke={carbon} strokeWidth="2" />
          <path d="M-14 -72H14M0 -83V-89M-17 -3Q9 -23 15 -59" stroke="#363a3c" strokeWidth="4" />
        </g>
      </defs>
      <path d="M75 671L895 610L1056 710L134 794Z" fill="#35493e" />
      <path d="M771 635L850 630L871 658L747 669L732 646Z" fill={rubber} />
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="488" y1="0" x2="568" y2="0">
          <stop stopColor={carbon} />
          <stop offset=".75" stopColor={pearl} />
          <stop offset=".76" stopColor="#c79949" />
          <stop offset=".79" stopColor="#c79949" />
          <stop offset=".8" stopColor={pearl} />
        </linearGradient>
        <linearGradient id={id + "-down"} href={"#" + id} x1="612" y1="413" x2="663" y2="346" />
        <linearGradient id={id + "-fork"} href={"#" + id} x1="770" y1="405" x2="739" y2="333" />
        <g id={id + "-bottle"}>
          <path d="M-17 0V-54L-14 -64L-17 -70V-82H17V-70L14 -64L17 -54V0Z" fill="#141619" stroke={carbon} strokeWidth="2" />
          <path d="M-14 -72H14M0 -83V-89M-17 -3Q9 -23 15 -59" stroke="#363a3c" strokeWidth="4" />
        </g>
      </defs>
      <path d="M752 647L850 640" stroke={shell} strokeWidth="13" />
      <g transform="translate(801 488) scale(.93 1)">
        <circle r="162" stroke={rubber} strokeWidth="16" />
        <circle r="142" stroke="#202225" strokeWidth="27" />
        <path d={spokes} stroke={rubber} strokeWidth="1.8" />
        <circle r="36" stroke={steel} strokeOpacity=".6" strokeWidth="6" />
        <path d="M-34 -11L34 11M-26 24L26 -24M-7 -34L7 34" stroke={rubber} strokeWidth="5" />
      </g>
      <g stroke={rubber}>
        <path d="M171 711L351 685L416 630M351 685L508 748" strokeWidth="25" />
        <path d="M166 720L191 717M338 695L357 693M493 749L523 757M408 630L424 627" strokeWidth="34" />
        <path d="M173 703Q130 690 123 747T82 761" strokeWidth="4" />
        <path d="M192 567Q220 437 286 485" strokeWidth="14" />
      </g>
      <path d="M166 698L156 618Q156 590 184 553L228 496Q242 476 300 469Q363 465 348 554L312 682Z"
        fill={shell} stroke={steel} strokeOpacity=".45" strokeWidth="3" />
      <ellipse cx="235" cy="618" rx="66" ry="68" fill={rubber} stroke={steel} strokeOpacity=".45" strokeWidth="6" />
      <circle cx="235" cy="618" r="44" stroke={shell} strokeWidth="38" strokeDasharray="5 13" />
      <circle cx="235" cy="618" r="25" fill={shell} />
      <path d="M251 523L270 521" stroke={ink} strokeWidth="4" opacity=".65" />
      <g stroke={steel} strokeWidth="4">
        <circle cx="317" cy="527" r="29" fill="#626b63" />
        <circle cx="317" cy="527" r="19" />
        <path d="M317 507L525 499A52 52 0 0 1 540 601L344 629Q329 630 328 611L311 567Q294 551 298 526Q300 508 317 507Z" />
      </g>
      <g stroke={rubber}>
        <path d="M450 285L414 179" stroke={carbon} strokeWidth="23" />
        <path d="M358 169L392 183H430L459 169" strokeWidth="4" />
        <path d="M344 158Q376 167 463 164Q477 166 465 173L370 174Q347 170 344 158Z" fill={rubber} />
        <path d="M709 238L700 208L753 208L798 190L834 195C856 237 833 265 793 266M753 208L731 180L712 180"
          strokeWidth="16" />
        <path d="M828 195L859 171L856 191M712 180L725 158" strokeWidth="15" />
        <path d="M855 187Q865 208 848 238M725 167L721 202" strokeWidth="6" />
        <path d="M316 528L310 570L339 615" strokeWidth="11" />
        <path d="M310 553L317 570" strokeWidth="23" />
      </g>
      <g fill={carbon}>
        <path d="M317 522L533 541V564L317 533Z" />
        <path d="M317 528L451 357" stroke={carbon} strokeWidth="10" />
        <path d="M513 552Q507 427 437 364L460 333Q534 404 551 552Z" />
        <path d="M430 268L460 264L467 274L523 267Q498 284 458 367L437 364L465 316Q469 308 441 302Z" />
        <path d="M441 275L692 231L717 220L739 294L701 302Q699 247 650 254L449 292Z" fill={`url(#${id})`} />
        <path d="M528 550L719 289" stroke={`url(#${id}-down)`} strokeWidth="38" />
        <path d="M705 296Q721 278 742 290L822 491L808 496Z" fill={`url(#${id}-fork)`} />
      </g>
      <use href={"#" + id + "-bottle"} transform="translate(550 452) rotate(-17)" />
      <use href={"#" + id + "-bottle"} transform="translate(573 425) rotate(36)" />
      <circle cx="815" cy="493" r="8" fill={rubber} />
      <circle cx="532" cy="552" r="33" stroke={steel} strokeWidth="6" />
      <circle cx="532" cy="552" r="47" stroke={rubber} strokeWidth="9" />
      <path d="M493 529L571 575M506 591L557 514M532 552L596 615M578 618L615 612M499 464L504 485"
        stroke={rubber} strokeWidth="12" />
      <circle cx="532" cy="552" r="7" fill={steel} />
    </svg>
  );
}
