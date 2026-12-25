import { Alert, AlertDescription } from "@/components/ui/alert";
import { profileDoubt, type CriticalPowerModel } from "../../../../src/engine/criticalPower";
import { t } from "../../../shared/i18n";

/** Says when the figures come from efforts that were not all-out, and which one to ride. */
export function ProfileDoubtNote({ model }: { model: CriticalPowerModel }) {
  const doubt = profileDoubt(model);
  if (!doubt) return null;
  return (
    <Alert className="mt-3" role="note">
      <AlertDescription className="text-foreground">
        {doubt === "short-effort"
          ? t("Your best 5 minutes barely beat your best 20, so this reserve is probably too small. Ride 5 minutes flat out for advice you can trust.")
          : t("Your best 20 minutes are far below your best 5, so this reserve is probably too big. Ride 20 minutes flat out for advice you can trust.")}
      </AlertDescription>
    </Alert>
  );
}
