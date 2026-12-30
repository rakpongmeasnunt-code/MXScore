# MXScore

An offline-first lap recorder and league leaderboard for motocross events. It runs entirely in the browser — no install or build step — so you can time motos live at the gate and watch the championship standings update instantly.

## Open the app

Double-click one of these files in this folder:

- **`Open MXScore.bat`** — opens the app in your default browser.
- **`Open MXScore (App Mode).bat`** — opens a clean app window in Microsoft Edge (no tabs or address bar). Falls back to your default browser.

You can also open `index.html` directly.

Your data is saved in the browser on this computer. Use the same browser and the same Windows user each race day.

## Demo sign-in

Default scorer PIN: **`1234`**

Change it (or turn PIN sign-in off) in **Settings → Scorer sign-in**. The demo hint disappears once you change the PIN.

## What it does

### Leaderboard
- Championship standings with **separate points tables for Moto 1 and Moto 2** (Moto 2 worth more). Fully configurable in Settings.
- Filter by rider class, or view **All classes** overall.
- Per rider: total points, wins, podiums, races entered and best lap.
- Export the standings to CSV.

### Riders
- Register riders with number, name, class, team, bike and a plate colour.
- **Bike → colour:** picking Yamaha/Honda/KTM/Kawasaki/Husqvarna sets the plate colour automatically (blue/red/orange/green/white).
- Add a **profile picture** for each rider (it's resized and saved on this device).
- Colour-code each **class** in Settings so classes are easy to spot at a glance.
- Filter the rider list by class.
- Mark riders inactive without losing their results.

### Races (events & motos)
- Organise race days into **events**, each holding multiple **motos** (races).
- Each race has a class, a lap count, and a **moto number** (Moto 1 or Moto 2) which decides its points table. When you pick the race's class, only riders of that class are offered in the entry list.

### Live timing
- **Drop the gate** to start the race clock.
- **Tap a rider** each time they cross the line — the first tap records lap 1 from the gate, each later tap records the lap time automatically.
- **Or type a rider number + Enter** — a fast keyboard path for one-handed scoring (the number entry is always focused while a race is live).
- Riders auto-finish when they complete the required laps.
- Undo the last lap, add a lap time manually, or delete a lap.
- Finish the race to lock the results and award points.

### Results
- Automatic finishing order by total time, with DNF riders ranked behind by laps completed.
- Adjust finishing order with up/down arrows, and mark riders **DNF** or **DNS**.
- Export any race's results to CSV.

### Public display
- Click **View live leaderboard** on the sign-in screen (no PIN needed) or the **monitor** button in the top bar to open a full-screen, auto-refreshing racing-style display — perfect for a TV or projector at the track.
- **Standings** tab: dark motorsport theme with a top-3 **podium showcase**, class tabs (e.g. Pro 250, Semi Pro…), a rider search box, and a sortable standings table (click column headers). Pick **All classes** for the overall table or one class to isolate that championship.
- **Live race** tab: provisional results as laps are recorded — position, laps, total time, gap and best lap, with DNF/DNS tags.
- Press **F** for true fullscreen, or **Esc** to exit.

### Shared league (cloud sync)
- This site is **already connected** to a Supabase project (league code `mxscore`). Everyone who opens the site **auto-syncs every 5 seconds** — no cables needed.
- **Read-only by default:** viewers see the live leaderboard but cannot edit anything. The **scorer** unlocks writing by entering the **sync key** in **Settings → Shared league**.
- The scorer device creates the league (first time it connects) and records laps; everyone else pulls the live standings.

#### Changing the connection / becoming the scorer
- Open **Settings → Shared league**. Fill in the URL, anon key and league code, and enter the **sync key** to write. Leave the sync key blank to stay read-only.
- For a brand-new project, create one at [supabase.com](https://supabase.com), run the whole contents of `supabase-setup.sql` in the **SQL Editor**, and copy the **Project URL** and **anon (public) key** from **Project Settings → API**.

> The Supabase **anon key is safe to include** in the app. Writing is protected by the **sync key** (kept only on the scorer's device). Never share your **service role key** or database password.

### Settings
- League name, rider classes, default laps and theme (light / dark).
- Edit the **Moto 1** and **Moto 2** points tables — add or remove finishing positions.
- **Export / Import / Reset** now work on the shared league: importing a backup or clearing all data replaces the cloud data (and every device updates), not just this browser.

## Points & ranking rules

- Each race is a **Moto 1** or **Moto 2** (or later motos). Moto 1 and Moto 2 use **separate points tables**, so Moto 2 is worth more than Moto 1 by default:
  - **Moto 1:** 20, 17, 15, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1
  - **Moto 2:** 25, 22, 20, 18, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1
  - Both tables are fully editable in **Settings → Championship points**.
- A rider who completes the target lap count is **Finished** and is ranked by total time (fastest first). Finishers score points by finishing position (using that moto's table).
- A rider with some laps but not the full count is **DNF** — ranked behind all finishers, by laps completed then time. **DNF riders score 0 points.**
- A rider with no laps is **DNS**. **DNS riders score 0 points** and receive no position.

## Data & backups

Everything is stored in the browser's `localStorage` under `mxscore.v1`.

- **Back up regularly:** Settings → Data → **Export backup**.
- **Restore:** Settings → Data → **Import backup**.
- **Move to another PC:** export the JSON on one machine and import it on the other.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | App layout and markup |
| `styles.css` | Theme, layout and responsive styles |
| `app.js` | Application logic, local data, timing and cloud sync |
| `supabase-setup.sql` | Database schema and functions to run once in Supabase |
| `Open MXScore.bat` | Launch in the default browser |
| `Open MXScore (App Mode).bat` | Launch in a dedicated Edge app window |

## Troubleshooting

- **Nothing happens when I double-click the launcher:** right-click `index.html` → Open with → your browser.
- **My data disappeared:** check you are using the same browser and Windows user, and that you did not clear browsing data. Restore your latest backup.
- **The app opens but changes won't save:** allow local storage / cookies for local files in your browser, or use Edge/Chrome.
