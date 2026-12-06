import { useEffect, useState } from "react";
import { Spinner } from "@/components/affectui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import type { SetupStatus } from "../../../shared/api";
import type { Settings } from "../../../shared/settings";
import { SensorPanel } from "../components/Sensors";
import { PageHeading, ZwiftMark } from "../components/Shell";

export function Setup({ settings, onDone }: { settings: Settings; onDone: (s: Settings) => void }) {
  const [status, setStatus] = useState<SetupStatus>();
  const [folderError, setFolderError] = useState("");
  const [token, setToken] = useState(settings.token);
  const [serverMessage, setServerMessage] = useState("");
  const [finishing, setFinishing] = useState(false);
  const [testing, setTesting] = useState(false);

  async function refresh() {
    try {
      setStatus(await window.coach.setupStatus());
      setFolderError("");
    } catch {
      setFolderError("Could not check the rides folder.");
    }
  }
  useEffect(() => { void refresh(); }, []);

  const chooseFolder = async () => {
    try {
      const folder = await window.coach.chooseFolder();
      if (!folder) return;
      await window.coach.setSettings({ activitiesDir: folder });
      setStatus(undefined);
      await refresh();
    } catch {
      setFolderError("Could not change the rides folder.");
    }
  };

  const test = async () => {
    setTesting(true);
    setServerMessage("Testing the server…");
    try {
      await window.coach.setSettings({ token });
      setServerMessage((await window.coach.checkServer()).message);
    } catch {
      setServerMessage("Could not test the server.");
    } finally {
      setTesting(false);
    }
  };

  const finish = async () => {
    setFinishing(true);
    try {
      onDone(await window.coach.setSettings({ token, setupDone: true }));
    } catch {
      setFolderError("Could not finish setup.");
    } finally {
      setFinishing(false);
    }
  };

  const ready = !!status?.rides;
  return (
    <>
      <PageHeading title="First-time setup">
        <p>Choose the folder with your Zwift rides to build your profile.</p>
      </PageHeading>
      <div className="workspace-grid">
        <section className="grid gap-3" aria-labelledby="fit-folder">
          <h2 className="section-title flex items-center gap-1.5" id="fit-folder"><ZwiftMark />Zwift rides</h2>
          <p role="status">
            {!status ? folderError ? "Folder needs checking" : "Looking for the folder…"
              : !status.exists ? "Folder not found"
              : ready ? `${status.rides} FIT ride${status.rides === 1 ? "" : "s"}`
              : "No FIT rides found"}
          </p>
          {status && <p className="text-sm text-muted-foreground wrap-anywhere">{status.activitiesDir}</p>}
          {folderError && <Alert variant="destructive"><AlertDescription>{folderError}</AlertDescription></Alert>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void chooseFolder()}>Choose folder</Button>
            <Button type="button" onClick={() => void finish()} disabled={!ready || finishing || testing}>
              {finishing && <Spinner />}Build my profile
            </Button>
          </div>
        </section>
        <div className="grid gap-5">
          <section aria-labelledby="setup-sensors">
            <h2 className="section-title mb-2" id="setup-sensors">Sensors (optional)</h2>
            <SensorPanel />
          </section>
          <Separator />
          <section aria-labelledby="setup-server">
            <h2 className="section-title mb-3" id="setup-server">Server (optional)</h2>
            <Field className="gap-2">
              <FieldLabel htmlFor="setup-token">Access token</FieldLabel>
              <Input id="setup-token" type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} />
            </Field>
            <Button type="button" variant="outline" className="mt-3" onClick={() => void test()} disabled={testing || finishing}>{testing && <Spinner />}Test server</Button>
            {serverMessage && <p className="mt-2 text-sm text-muted-foreground" role="status">{serverMessage}</p>}
          </section>
        </div>
      </div>
    </>
  );
}
