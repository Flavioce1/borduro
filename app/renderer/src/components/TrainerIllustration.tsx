/** Drive-side view used during loading and on machines without WebGL. */
const spokes = Array.from({ length: 24 }, (_, i) => {
  const rim = i * Math.PI / 12;
  const flange = rim + (i % 4 < 2 ? 1 : -1) * Math.PI / 3;
  return `M${12 * Math.cos(flange)} ${12 * Math.sin(flange)}L${132 * Math.cos(rim)} ${132 * Math.sin(rim)}`;
}).join("");

export function TrainerIllustration() {
  const ink = "var(--stage-ink)";
  const steel = "var(--stage-ink-soft)";
  const rubber = "#0b100f";
  const shell = "#243d33";
  return (
    <svg viewBox="32 124 1060 680" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M75 671L895 610L1056 710L134 794Z" fill="#35493e" />
      <path d="M771 635L850 630L871 658L747 669L732 646Z" fill={rubber} />
      <path d="M752 647L850 640" stroke={shell} strokeWidth="13" />
      <g transform="translate(801 488) scale(.93 1)">
        <circle r="162" stroke={rubber} strokeWidth="16" />
        <circle r="158" stroke="#ad8053" strokeWidth="8" />
        <circle r="143" stroke="#1b201e" strokeWidth="22" />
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
        <path d="M451 295L413 181M713 246L702 214L755 200" strokeWidth="18" />
        <path d="M330 164Q375 183 468 174L472 168Q400 159 330 164Z" fill={rubber} strokeWidth="7" />
        <path d="M752 200Q827 224 837 207C855 254 828 283 789 283M752 200Q743 179 733 189L711 204" strokeWidth="16" />
        <path d="M835 210L856 188Q864 223 848 258M735 189L757 170L747 225" strokeWidth="9" />
        <path d="M316 528L310 570L339 615" strokeWidth="11" />
        <path d="M310 553L317 570" strokeWidth="23" />
      </g>
      <g stroke={ink}>
        <path d="M317 528L532 552M317 528L463 350" strokeWidth="10" />
        <path d="M532 552L449 292L712 248" strokeWidth="16" />
        <path d="M532 552L726 298L712 246" strokeWidth="27" />
        <path d="M726 298L815 493" strokeWidth="15" />
      </g>
      <circle cx="815" cy="493" r="8" fill={rubber} />
      <circle cx="532" cy="552" r="33" stroke={steel} strokeWidth="6" />
      <circle cx="532" cy="552" r="47" stroke={rubber} strokeWidth="9" />
      <path d="M493 529L571 575M506 591L557 514M532 552L596 615M578 618L615 612M499 464L504 485"
        stroke={rubber} strokeWidth="12" />
      <circle cx="532" cy="552" r="7" fill={steel} />
    </svg>
  );
}
