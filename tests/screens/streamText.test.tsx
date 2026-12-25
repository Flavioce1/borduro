import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StreamText } from "../../app/renderer/src/components/StreamText";
import { setLanguage } from "../../app/shared/i18n";

const words = (text: string) => [...render(<StreamText text={text} />).container.querySelectorAll(".stream-word")].map((word) => word.textContent);

describe("StreamText", () => {
  afterEach(() => setLanguage("en"));

  it("fades in one word at a time", () => {
    expect(words("Yes: go  now.\nTwo minutes.")).toEqual(["Yes:", "go", "now.", "Two", "minutes."]);
  });

  it("keeps a French figure with its unit, and the colon with its word", () => {
    setLanguage("fr");
    expect(words("Oui : tiens 250 W.")).toEqual(["Oui\u00A0:", "tiens", "250\u00A0W."]);
  });
});
