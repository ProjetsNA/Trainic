# Trainic for Nolio (Chrome extension)

Links Trainic to the Nolio account signed in to this Chrome. It does four things and nothing else:

1. Reads today's home trainer session from Nolio (its steps, or its name and planned time).
2. Reads FTP, max heart rate and heart rate zones from Nolio (Nolio is the source of truth).
3. The toolbar icon opens a small menu: **Open Trainic** (or bring it forward; Trainic loads today's workout itself), or **↻ Refresh from Nolio** to read it again. It also shows when Nolio was last read.
4. On Save & quit, sends the ride's .fit to Nolio, the way Nolio's own Import button does.
   If that fails, the .fit downloads instead and History offers "Send to Nolio".

No password or API key: it uses your normal Nolio sign-in. Nothing is stored by the extension.

## Install (developer mode)

1. Download `trainic-extension.zip` and unzip it.
2. In Chrome open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped folder (the one that holds `manifest.json`).
4. Pin it: puzzle icon in the toolbar, then the pin next to "Trainic for Nolio".
5. Make sure you are signed in at nolio.io in the same Chrome.

To update: replace the folder with the new one and click the reload arrow on the extension's card.
