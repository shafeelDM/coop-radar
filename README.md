# CO-OP RADAR

A fast, zero-build website for discovering new and upcoming co-op games on PC, backed by an automated Steam Store API updater so the list stays fresh every 2 days.

## Features
- Live-updated Steam PC co-op catalog (`games.js`) combining curated favorites with newly trending and upcoming releases
- Filters for **Online**, **Split-Screen**, **Crossplay**, **Friend's Pass**, **Squad Size**, **Status**, and **Genre**
- **Grid** and dynamic **Roadmap** views
- **Squad List** saved in `localStorage` with **Share Link** (`?squad=...`) so you can send your exact shortlist to your brother or friends, plus **Copy for Discord**
- **Pick Tonight** randomizer and keyboard shortcuts (`/`, `Ctrl/Cmd+K`, `Esc`, `←`, `→`)

## Publish on GitHub Pages
1. Create a new public repository on GitHub (for example, `coop-radar`).
2. Push this folder to the `main` branch:
   ```powershell
   git remote add origin https://github.com/<your-username>/coop-radar.git
   git push -u origin main
   ```
3. In your GitHub repo, open **Settings → Pages**:
   - **Source:** Deploy from a branch
   - **Branch:** `main` / `/ (root)`
   - Click **Save**
4. Under **Settings → Actions → General → Workflow permissions**, confirm **Read and write permissions** is enabled (the workflow also requests `contents: write`).
5. Share `https://<your-username>.github.io/coop-radar/` with your brother!

## Automatic Updates
- `.github/workflows/update-games.yml` runs `scripts/update_games.py` every 2 days at `13:00 UTC` (`cron: "0 13 */2 * *"`).
- To change to daily updates, change the cron expression to `"0 13 * * *"`.
- To refresh immediately, open the **Actions** tab on GitHub → **Update PC Co-op Games** → **Run workflow**.
- You can also run it locally anytime with `python scripts/update_games.py` (uses Python 3 standard library only).

## Customizing Curated Games
Edit `scripts/curated_overrides.json` to pin games, tweak player counts, or add custom "Why play co-op" notes.
