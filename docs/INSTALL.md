# Installing Borduro

Take the file for your computer on the [Releases page](https://github.com/Flavioce1/borduro/releases), and only there.
In the names below, `<version>` is the number of the release, such as `0.1.0`.

| Your computer | File to download | Steps |
| --- | --- | --- |
| Mac with an Apple chip (M1 or later) | `Borduro-<version>-mac-arm64.dmg` | [macOS](#macos) |
| Mac with an Intel processor | `Borduro-<version>-mac-x64.dmg` | [macOS](#macos) |
| Windows PC | `Borduro-<version>-windows-setup.exe` | [Windows](#windows) |
| Windows PC, without installing anything | `Borduro-<version>-windows-portable.exe` | [Windows](#windows) |

**Your computer will warn you the first time.** Borduro has no paid signing certificate yet, so neither Apple nor
Microsoft knows who made it. This guide says what you will see and what to press. French names are in *italics*.

Already installed? [First start](#first-start) · [Update](#update) · [Uninstall](#uninstall) ·
[Your data](#your-data) · [Troubleshooting](#troubleshooting)

## Before you download

- **Which Mac?** Apple menu → **About This Mac** (*À propos de ce Mac*). A line **Chip** (*Puce*) means an Apple chip, a
  line **Processor** (*Processeur*) means Intel. ([Apple's page](https://support.apple.com/en-us/116943))
- **System:** macOS 13.4 (Ventura) or later, or Windows 10 (version 1903) or 11, 64-bit. There is no version for Windows
  on Arm.
- **Voice questions** on a PC or an Intel Mac need a processor with AVX2, which nearly all have had since 2013. The rest
  works without it.
- **Free space:** about 1 GB with the downloads below, 1.7 GB with the larger speech model.

Borduro downloads these later, only when you press the button, which shows the size. They then work without the network.

| Download | Size | What for |
| --- | --- | --- |
| Natural voice | 221 MB | The coach's voice, in English and French. Without it, a voice of your system speaks |
| Speech model | 60 MB | Asking questions out loud |
| Larger speech model | 672 MB | Hears questions better, above all in French, if you choose it in Settings |
| Pocket voice | about 120 MB per language | Another voice, if you choose it in Settings |
| Number reader | 13 MB | Only for Rouvy and MyWhoosh |

## Check the download (optional)

This tells you that the file arrived whole and is the one published on the Releases page. Download `SHA256SUMS.txt` from
the same release into your Downloads folder, next to the installer, then paste one command.

**macOS**, in the Terminal app:

```bash
cd ~/Downloads && shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

The name of your file must be followed by `OK`. If you rarely use Terminal, macOS may
[block the paste](https://support.apple.com/en-us/127377) first: compare the command with the one above, then choose
**Paste Anyway**.

**Windows**, in PowerShell (Start menu, type `PowerShell`):

```powershell
cd ~\Downloads; Get-FileHash Borduro-*.exe | ForEach-Object { if (Select-String -Quiet $_.Hash SHA256SUMS.txt) { "OK  " + $_.Path } else { "DIFFERENT  " + $_.Path } }
```

`FAILED` or `DIFFERENT`: delete the file and download it again. In PowerShell, an installer of another version left in
Downloads also shows `DIFFERENT`.

## macOS

1. Open the `.dmg` and drag **Borduro** onto **Applications**.
2. Open Borduro from the Applications folder. macOS refuses and says that it could not check the app for malware. Press
   **Done** (*Terminé*), not **Move to Trash** (*Placer dans la corbeille*).
3. Open **System Settings → Privacy & Security** (*Réglages Système → Confidentialité et sécurité*) and scroll down to
   Security. Next to the message about Borduro, press **Open Anyway** (*Ouvrir quand même*). The button stays for about
   an hour after step 2.
4. Confirm with **Open Anyway** or **Open** (*Ouvrir*), then your password or Touch ID.

Borduro then opens with a double click, like any app. On macOS 13 and 14 a shorter way works: Control-click Borduro,
**Open**, then **Open** again. Apple removed it in macOS 15 (Sequoia). Apple describes the steps above in
[Safely open apps on your Mac](https://support.apple.com/en-us/102445).

**Why the warning?** macOS trusts an app when its developer has an Apple certificate and has sent it to Apple to be
scanned. Borduro has neither, so the message means "not checked by Apple", not "malware found". Apple advises opening
such an app only when you trust where it comes from. Borduro's code is public, and you can check your download as above.

**macOS says that Borduro is "damaged"?** That is another message: the app no longer matches its signature. Move it to
the Trash and download it again from the Releases page. If the message comes back, do not force it:
[tell us](https://github.com/Flavioce1/borduro/issues). Never turn Gatekeeper (the protection of macOS) off for Borduro,
and do not paste a command found on the web to get past this message.

### What macOS asks later

Each request comes when Borduro needs it. You can change your answer in **Privacy & Security**.

| Permission | When | What it is for |
| --- | --- | --- |
| Documents folder, listed in **Files & Folders** (*Fichiers et dossiers*) | First start | Reading the rides that Zwift keeps there |
| **Bluetooth** | You connect the first sensor | Power, heart rate, cadence |
| **Microphone** | You press **Test the microphone** in the setup, or ask your first question out loud | The question, transcribed on your Mac |
| **Screen & System Audio Recording** (*Enregistrement de l'écran et des sons du système*) | Only if you turn on **Show the same numbers as the game** for Rouvy or MyWhoosh | Reading the numbers in the game's window |
| **Accessibility** (*Accessibilité*) | Only if you give a media key of a handlebar remote to Borduro | Receiving that key |

## Windows

1. **The browser may hold the file back**, because few people have downloaded it.
   - Edge: next to the download, **More actions** (`…`) → **Keep** → **Show more** → **Keep anyway**.
   - Chrome: open the list of downloads (`Ctrl` `J`) and choose to keep the file. The name of the button depends on the
     version.
2. Double-click the file. When Windows shows **Windows protected your PC** (*Windows a protégé votre ordinateur*), press
   **More info** (*Informations complémentaires*), then **Run anyway** (*Exécuter quand même*).
3. **Installer:** it needs no administrator rights, adds a shortcut to the desktop and the Start menu, then opens
   Borduro.
   **Portable:** nothing is installed. It unpacks itself at each start, so its window takes about 10 seconds to show.

**Why the warning?** The file is not signed, and Microsoft's SmartScreen
[warns about any unsigned file](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)
that few people have downloaded. Each new version starts again from zero.

### No "Run anyway" button: Smart App Control

Some Windows 11 PCs have a stricter protection, Smart App Control. When it is on, it blocks unsigned apps that it does
not know, and Microsoft gives
[no way to allow a single app](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions).
See whether it is on in **Windows Security → App & browser control → Smart App Control settings** (*Sécurité Windows →
Contrôle des applications et du navigateur*).

If it is on, expect Borduro not to run on this PC for now. Use another computer, or wait for a signed version. Turning
Smart App Control off lowers the protection of the whole PC, for every app, and some versions of Windows only let you
turn it on again by reinstalling. We do not advise it for Borduro alone.

On a computer managed by a company or a school, the administrator may also have removed the button.

## First start

1. **Try the demo first.** On the first screen, press **Try a demo**: a made-up race of about 8 minutes. It needs no
   trainer, no game and no AI key, and nothing of it is saved.
2. **Then follow the setup**, nine short steps. Only one thing is required: what Borduro computes your profile from. One of
   these is enough:
   - rides in Zwift: the folder is found by itself;
   - rides with power on [Strava](USER-GUIDE.md#connect-strava): a few steps to connect it;
   - `.fit` files, for example exported from Garmin Connect: in the step **Zwift rides**, press **Import .fit**;
   - none of these? In the step **Your profile**, type your best average power over 5 and over 20 minutes.
3. **Coach AI: you can press Continue.** Without any AI key, your computer works out every figure, decision and alert,
   and the coach says them. An AI model only puts the answers into more natural words, and answers free questions such
   as *"should I eat now?"*. Add your own key or a local model whenever you like in **Settings → Coach AI**.

Next: the [user guide](USER-GUIDE.md), what each [game](GAMES.md) gives, and the
[handlebar remote](USER-GUIDE.md#handlebar-remote).

## Update

There is no automatic update. To hear of a new version, open the
[project page](https://github.com/Flavioce1/borduro) with a GitHub account and choose **Watch → Custom → Releases**.

Your settings, races and keys stay. If you want a copy first: **Settings → Your data → Save backup**.

- **macOS:** quit Borduro with `⌘Q` (closing the window is not enough), open the new `.dmg`, drag Borduro onto
  Applications and choose to replace it. Without a certificate, macOS takes each version for a new app. You may
  see:
  - the warning of the first time, with the same steps;
  - a request for your Mac password, before the window shows, to use `borduro Safe Storage`. This is where macOS keeps
    the key that protects your API keys and Strava connection. If you refuse, Borduro opens but cannot read them;
  - the permissions again. For Rouvy and MyWhoosh, remove Borduro from the list **Screen & System Audio Recording**, add
    it again, then restart Borduro.
- **Windows:** run the new installer. If Borduro is open, it offers to close it, and a race under way can be resumed.
  With the portable version, replace the file with the new one.

## Uninstall

- **macOS:** quit Borduro, then move it from Applications to the Trash.
- **Windows:** **Settings → Apps → Installed apps → Borduro → Uninstall**. For the portable version, delete the file.

Your data stays, and a new installation finds it again. To remove it too, start in Borduro, before you uninstall:
**Settings → Your data → Erase…**, which also ends its access to Strava. After the uninstall, delete the data folder
below: it still holds the voices and the speech model.

## Your data

| | macOS | Windows |
| --- | --- | --- |
| Settings, races, imported rides, voices | `~/Library/Application Support/borduro` | `%APPDATA%\borduro` |
| The app | `/Applications/Borduro.app` | `%LOCALAPPDATA%\Programs\borduro` |
| To open such a folder | Finder → **Go → Go to Folder…**, paste the path | `Windows` `R`, paste the path |

- The installed and the portable versions for Windows use the same data.
- **Settings → Your data → Save backup** puts your races, imported rides and preferences in one file, to take to another
  computer. It leaves out API keys and Strava. The file is not encrypted: keep it somewhere private.
- Your Zwift, Rouvy and MyWhoosh files are never changed.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| macOS: no **Open Anyway** button | Open Borduro once more, press **Done**, then look again in Privacy & Security |
| "Borduro is not allowed to read this folder" (macOS) | Allow the Documents folder for Borduro in **Privacy & Security → Files & Folders**, then restart Borduro |
| **Build my profile** cannot be pressed | Borduro has nothing to compute your profile from yet: import `.fit` files in the step **Zwift rides**, connect Strava, or type your best 5 and 20-minute powers in the step **Your profile** |
| "No server answered at this address" after **Save and test** | "Borduro server" is for people who run their own. Choose **No AI** in **Who phrases the answers**: the coach works without one |
| "No sensor found" or "The sensor did not answer" | Turn the pedals or put the strap on. Check that no other app, phone or bike computer is connected to the sensor: some accept one connection only. Then press **Connect** again |
| "Borduro is not allowed to use Bluetooth" (macOS) | Allow Borduro in **Privacy & Security → Bluetooth**, then restart Borduro |
| Rouvy or MyWhoosh numbers gone after an update (macOS) | See [Update](#update): remove Borduro from the list, add it again, restart |
| "The speech engine could not start" | Install Borduro again. On Windows, check that your antivirus does not block `whisper-cli.exe` |
| "This computer's processor is too old for voice questions" | It has no AVX2. Ask with the buttons or the keyboard |
| The voice, the speech model or the number reader cannot be downloaded | Check your Internet connection and the free space on the disk, then press the button under the message. The coach works meanwhile: a system voice speaks, and you ask with the buttons or the keyboard. These files come from Hugging Face (`huggingface.co` and `hf.co`), which some networks block |
| The check says "no file was verified" | The installer and `SHA256SUMS.txt` must both be in Downloads, under their original names (no `(1)`) |

Something else, or a screen that does not match this guide? The macOS and Windows warnings are described from Apple's
and Microsoft's pages, and they change with the systems.
[Open an issue](https://github.com/Flavioce1/borduro/issues/new/choose) with your system version and the name of the
file you installed.
