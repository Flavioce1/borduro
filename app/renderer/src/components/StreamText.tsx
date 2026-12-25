import { typeset } from "../../../shared/i18n";

/**
 * Text that arrives little by little (the coach's answer): each new word fades in where it lands.
 * Words keep their place in the list, so the ones already shown never move or flash. A no-break space does not
 * separate two words: "80 W" is one.
 */
export function StreamText({ text }: { text: string }) {
  const words = typeset(text).split(/[ \n]+/).filter(Boolean);
  return (
    <>
      {words.map((word, index) => (
        <span key={index}>
          <span className="stream-word">{word}</span>
          {index < words.length - 1 ? " " : ""}
        </span>
      ))}
    </>
  );
}
