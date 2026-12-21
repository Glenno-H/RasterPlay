# Playing and sharing

## Finding something to play

The shelf starts with all connected games. **Discover** can save a combination of filters as a smart collection for the current player. It runs the search again each time you open it. Try **Surprise me**, choose a theme, then select **Pick a game**. The [museum guide](discovery.md) explains the timeline and filters.

On the shelf or list, select the title for details or the play button to start. In Spotlight, choose **Details**. Rating, review, version vote and recorded play time belong to this browser profile. Turn off recent history to stop recording new sessions. Play time is time in the player, including loading and pauses. Use **Add to comparison** on two different releases to see their details and available screenshots together.

### Metadata and personal media

A paired administrator can use **Look up metadata on Wikidata** in a game’s details. Review the search text before sending it to Wikidata, then choose the entry you want. Scans never perform this search. You can also download a game’s metadata JSON, edit it and import it through Discover. Entries use system and release IDs. A new scan keeps the metadata when paths stay the same. The shared store holds up to 4 MiB.

Add your own front and back covers, keyboard overlay, PDF manual or video in **Personal covers, manual, keyboard and video**. Images can be PNG, JPEG or WebP up to 8 MiB. Manuals can be up to 25 MiB and MP4 or WebM clips up to 64 MiB. These are browser-local attachments. Manuals open as downloads. The keyboard overlay is also available below the running game.

### Translations

In **Game tools → Translations and patches**, choose an IPS patch for the exact release. Play the patched copy from there. RasterPlay modifies a copy in memory and uses a separate ID for its saves. It leaves the library file alone. This works with supported single-ROM games up to 32 MiB. Patches up to 512 KiB can be remembered locally. Larger patches up to 8 MiB work for the session.

## Arcade and controllers

**Arcade** uses the current shelf selection. Left and Right move one game, Up and Down move ten. Use A to play and B to leave the arcade, or select the buttons on screen. **TV mode** requests browser fullscreen. The game’s own controls take over after launch. Use Escape or the browser’s fullscreen control to return to windowed mode.

EmulatorJS can map controllers to separate ports under **Controller setup**. Choose a game that supports multiple players. The original CPC player uses its own keyboard and gamepad controls. In the served edition, try **Display** for scanlines, a warm CRT or monochrome. Cheat controls are offered on FCEUmm, Nestopia, SNES9x, Gambatte, mGBA and Genesis Plus GX. Use a code suited to the release and core.

### Play on two devices

On a trusted local network, use HTTPS and two compatible browsers. Start a two-player game on a supported system such as NES or SNES. Select **Invite player 2 → Create room**, then enter the code in **Join room** on the other device within two minutes. Share the code privately. The first guest to answer has access to the video and second controller. The host can disconnect them at any time.

The host runs the game and keeps the sound. WebRTC sends game video directly to the guest and returns digital controller input. It uses no external relay. Firewalls or networks isolating clients may prevent connection. The guest can use a standard gamepad or the arrows, Z, X, A, S, Q, E, V and Enter. This mode does not handle analog sticks or remote keyboards.

## Checkpoints and saves

Cores with state support show checkpoint controls. **Save checkpoint** captures the current game and a preview. **Back** also tries to save after three seconds of play. A compatible checkpoint can be resumed from the shelf. For a local file, reopen the same file and select **Load checkpoint**. The original CPC player lacks these controls. **Enable rewind** samples states for the last 20 seconds within a 32 MiB memory budget. Larger states shorten that window.

- **Save vault → Export backup** downloads your profile’s checkpoint file. Import it on another device with **Restore backup**. Each profile holds up to 24 checkpoints or 32 MiB. A single state can be up to 12 MiB.
- **Transfer to another device** uploads only on request. Create a private vault, then enter its code on the other device and choose **Download and merge**. For later changes, download before uploading. Merging keeps the newest checkpoint for each game and compatible configuration. The online limit is 18 MiB per vault, including encoding.
- Anyone with the code can read, replace or delete that vault. Keep it private. Codes can be remembered by the browser. **Delete online vault** revokes the code. Online copies expire 30 days after the last upload.
- Use the same game, emulator build, firmware and options. A changed file at the same library path can invalidate a state. Keep separate backups of important game data. Checkpoint exports exclude ordinary battery saves, firmware, personal media, games and preferences.

## Household

The household board uses shared library storage. Weekly challenges rotate on Mondays at 00:00 UTC and can change if the server library changes. Enter scores manually. Nicknames are labels and scores are self-reported. Choose **Game tools** for a game’s high scores, instructions and compatibility reports. Choose **Household** to share a copy of a personal collection. Recipients can copy it into their own profiles. Shared lists contain references to existing library entries.

Anyone with access to the server can see and post on this board. Use a private network. The board retains up to 5,000 scores, 1,500 reports and 100 shared lists. A library layout export excludes this data. Back up the server state directory to keep it.

### RetroAchievements

**Game tools → RetroAchievements** can display an existing game progress export. RasterPlay cannot award achievements. To use the optional [game progress API](https://api-docs.retroachievements.org/v1/get-game-info-and-user-progress) helper, run this on your own computer with your username and the game’s numeric RetroAchievements ID.

```sh
python3 tools/achievements.py USERNAME GAME_ID progress.json
```

Enter your web API key at the hidden terminal prompt. The helper contacts RetroAchievements directly. Import the resulting JSON under the matching game and confirm the title. Re-import a newer file to refresh progress.

## Library health

A paired browser can inspect the last index for cover gaps and incomplete numbered sets. **Verify files** starts a separate read-only job that can run for hours on a large share. Closing the dialog leaves the job running. Reopen it to stop the job or download the report before another job starts or the service restarts.

The job checks playable file layouts, counts game bytes and uses SHA-256 for exact duplicates. It checks the extracted ROM for single-game ZIPs and the archive for arcade sets. A read failure or unsupported layout warrants investigation. For stronger verification, compare against your own Logiqx XML DAT. The browser matches SHA-256, SHA-1 or CRC in descending order of availability. A mismatch may also mean you have a different release. No files are moved or deleted.
