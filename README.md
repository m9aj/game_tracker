# Game Tracker

A lightweight Steam game backlog and playthrough tracker built with FastAPI, SQLite, and vanilla HTML/CSS/JS.

## Features
- Track Purchase Date, Started Date, Completed Date, Play Count, Status, Playtime, Rating (1-5), and Notes
- Auto-lookup Steam App ID & cover art via Steam Store search
- Optional Steam Web API sync for owned games & playtime
- One-click `+1` Play Count, `Start Today`, and `Complete Today` actions
- JSON & CSV import/export

## Deployment
Managed via `~/Projects/server`:
```bash
cd ~/Projects/server && ./install game-tracker
```
Data is persisted at `/mnt/containers/data/game-tracker/games.db`.
