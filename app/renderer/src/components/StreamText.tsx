/**
 * Text that arrives little by little (the coach's answer): each new word fades in where it lands.
 * Words keep their place in the list, so the ones already shown never move or flash.
 */
export function StreamText({ text }: { text: string }) {
  const words = text.split(/\s+/).filter(Boolean);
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
