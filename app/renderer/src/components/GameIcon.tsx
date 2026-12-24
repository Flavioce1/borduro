import { useEffect, useState } from "react";
import type { GameApp } from "../../../../src/game/running";
import type { GameIconUrls } from "../../../shared/screen";
import { ZwiftMark } from "./Shell";

/** Icons of the installed games, kept up to date. */
function useGameIcons(): GameIconUrls {
  const [icons, setIcons] = useState<GameIconUrls>({});
  useEffect(() => {
    let live = true;
    const off = window.coach.onGameIcons(setIcons);
    void window.coach.gameIcons().then((current) => { if (live) setIcons((later) => ({ ...current, ...later })); }, () => undefined);
    return () => {
      live = false;
      off();
    };
  }, []);
  return icons;
}

/** The icon of a game as its own app shows it; nothing when the app is not on this computer. */
export function GameIcon({ game, size = 16 }: { game: GameApp; size?: number }) {
  const icon = useGameIcons()[game];
  if (game === "zwift") return <ZwiftMark size={size} />;
  return icon ? <img src={icon} width={size} height={size} alt="" className="inline-block shrink-0 object-contain" data-testid={`icon-${game}`} /> : null;
}
