# 🎨 Scribble Battle

A real-time multiplayer **drawing & guessing game** (SYCS Computer Science field project).
Players take turns drawing a secret word while everyone else races to guess it. Faster guesses = more points.

## 1. Technologies used

| Layer | Technology | Why |
|---|---|---|
| Frontend | HTML5, CSS3 (variables, grid, animations), vanilla JavaScript (ES modules), HTML5 Canvas | No framework needed, easy to explain |
| Real-time | **Socket.IO** | Instant 2-way communication (drawing strokes, guesses, timers) |
| Backend | **Node.js + Express** | Serves the website, REST API for login/profile |
| Auth | bcryptjs (password hashing) + JSON Web Tokens | Secure passwords, stateless sessions |
| Database | **MongoDB** (optional, via mongoose) **or** a JSON file (default) | Runs anywhere with zero setup |
| Sound | Web Audio API | Sound effects with no audio files |

## 2. Installation requirements

* **Node.js 18 or newer** (https://nodejs.org) – this also installs `npm`
* A modern browser (Chrome, Edge, Firefox, Safari)
* MongoDB is **optional**. Without it, users are stored in `data/db.json`.

## 3. Run it

```bash
cd scribble-battle
npm install        # installs express, socket.io, bcryptjs, jsonwebtoken (mongoose is optional)
npm start          # starts the server
```

Open **http://localhost:3000**.

To play with friends on the same Wi-Fi, find your computer's IP (e.g. `192.168.1.5`) and open `http://192.168.1.5:3000` on their phones/laptops.

**Test alone:** open two browser windows (use one normal + one private/incognito window), play as two different guests.

### Optional settings (environment variables)

| Variable | Meaning | Default |
|---|---|---|
| `PORT` | Server port | `3000` |
| `JWT_SECRET` | Secret used to sign login tokens (change it for real deployments) | dev value |
| `MONGODB_URI` | e.g. `mongodb://127.0.0.1:27017/scribblebattle` – turns on MongoDB | not set (JSON file) |

Example: `MONGODB_URI=mongodb://127.0.0.1:27017/scribblebattle npm start`
(on Windows PowerShell: `$env:MONGODB_URI="mongodb://127.0.0.1:27017/scribblebattle"; npm start`)

## 4. Project architecture

```
 Browser (HTML/CSS/JS)                         Node.js server
┌──────────────────────────┐   REST (fetch)   ┌─────────────────────────────┐
│ main.js  auth/lobby/     │ ───────────────► │ server/auth.js  (Express)   │──► server/store.js ──► MongoDB or data/db.json
│          profile/nav     │                  └─────────────────────────────┘
│ game.js  room + game UI  │   Socket.IO      ┌─────────────────────────────┐
│ board.js canvas drawing  │ ◄──────────────► │ server/sockets.js (events)  │
└──────────────────────────┘   (real time)    │ server/rooms.js  GAME ENGINE│ ◄─ server/words.js
                                              └─────────────────────────────┘
```

**Key idea:** the server is the *single source of truth*. Timers, scores, turn order and the secret word live in
`server/rooms.js`. Browsers only send intentions ("I guess X", "I drew a line") and display what the server broadcasts,
so nobody can cheat by editing their browser.

### Folder structure

```
scribble-battle/
├── package.json
├── server.js              ← entry point (Express + Socket.IO start-up)
├── README.md
├── data/                  ← db.json is created here automatically (JSON storage)
├── server/
│   ├── store.js           ← database layer (MongoDB or JSON file, same interface)
│   ├── auth.js            ← REST API: register, login, profile, avatar, leaderboard
│   ├── sockets.js         ← Socket.IO events (create/join/quick-match/ready/start/draw/chat)
│   ├── rooms.js           ← Room class: game rules, timers, scoring, drawing history
│   └── words.js           ← word bank (easy / medium / hard)
└── public/
    ├── index.html         ← single page with all screens (landing, auth, lobby, room, game, profile, rules)
    ├── css/style.css      ← dark/light themes, responsive layout, animations
    └── js/
        ├── main.js        ← start-up, navigation, login/sign-up/guest, lobby, profile
        ├── game.js        ← Socket.IO client, waiting room, game screen, overlays
        ├── board.js       ← DrawingBoard class (canvas drawing + remote strokes)
        ├── ui.js          ← toasts, confirm dialog, loader, view switching, theme, avatars
        ├── sound.js       ← sound effects + mute
        ├── confetti.js    ← winner confetti
        ├── api.js         ← fetch wrapper for REST calls
        └── state.js       ← shared state
```

## 5. How the game works

1. **Lobby:** create a private room (5-letter code), join by code / invite link, or press *Find a match*.
2. **Waiting room:** guests press **Ready**; the host picks rounds, draw time, word difficulty and presses **Start**.
3. **Turn:** server picks the drawer → drawer gets 3 words (15 s) → draws (30–180 s) → others guess in chat.
4. **Hints:** letters of the word are revealed at 50 % and 25 % time remaining.
5. **Scoring** (calculated on the server):
   `guess points = (50 + 450 × timeLeft/totalTime) × difficultyBonus` (easy ×1, medium ×1.25, hard ×1.5);
   the drawer gets 25 % of each correct guesser's points.
6. After every player has drawn once per round and all rounds are done → **winner announcement, podium, confetti**.
7. Logged-in players get their games/wins/points/best score/history saved automatically.

### Socket.IO events (good for the viva)

| Client → Server | Meaning |
|---|---|
| `room:create`, `room:join`, `room:quick`, `room:leave` | Lobby actions |
| `player:ready`, `room:settings`, `game:start`, `game:playAgain` | Waiting room |
| `turn:choose` | Drawer picks a word |
| `draw:start`, `draw:move`, `draw:end`, `draw:undo`, `draw:redo`, `draw:clear` | Drawing (drawer only – checked on server) |
| `chat:send` | Guess / chat message (drawer is rejected during their turn) |

| Server → Client | Meaning |
|---|---|
| `room:update` | Players, scores, settings, state |
| `game:countdown`, `turn:choosing`, `turn:choices`, `turn:start`, `turn:word`, `turn:hint`, `turn:end`, `game:over` | Game flow |
| `timer:tick` | Server countdown, once per second |
| `draw:start`, `draw:move`, `draw:sync` | Drawing relayed to guessers (`sync` = full redraw after undo/redo/clear) |
| `chat:message`, `guess:correct` | Chat, results |

## 6. Feature checklist

| Requirement | Status |
|---|---|
| Landing page (logo, animated bg, Play Now, How to Play, features, animated game preview, Login/Sign up) | ✅ |
| Register / login / logout / avatar / guest mode | ✅ |
| Private rooms, join by code, random matchmaking, player list, Ready, host Start | ✅ |
| Canvas: pencil, brush, 18 colours + custom colour, sizes, eraser, clear, undo, redo | ✅ |
| Real-time drawing sync, chat + guessing, correct-answer notifications, scoreboard, round + timer | ✅ |
| 3 word choices, difficulties, time-based points, rounds, turn rotation, winner, final leaderboard | ✅ |
| Profile: games, wins, points, best score, history | ✅ |
| Sound + mute, light/dark theme, countdown, confetti, toasts, loaders, rules page, confirm dialogs, empty states | ✅ |
| Keyboard shortcuts Ctrl+Z / Ctrl+Y | ✅ |

## 7. Honest limitations (say these in the viva before they ask!)

* **No reconnection:** if a player's connection drops mid-game they are removed from the room.
* **Games can only be joined from the lobby** (not while a match is running).
* **Quick match** puts you in an open public room; the host still presses Start (no automatic start).
* **Rooms live in server memory** – restarting the server ends all running games (user accounts are kept).
* **No password reset / e-mail verification**, and no rate-limiting on login (would be added for production).
* Guests' results are not saved (only registered users have stats).
* The default JSON-file storage is fine for a demo; use MongoDB for many users.
* Google Fonts are loaded from the internet; offline, the browser falls back to system fonts (everything still works).

## 8. Likely viva questions

* **Why Socket.IO instead of normal HTTP?** HTTP is request/response; the game needs the server to push drawing strokes and timers instantly to everyone.
* **How is cheating prevented?** Word, timer and scores exist only on the server; the secret word is sent only to the drawer (`turn:word`); the server rejects drawing events from non-drawers and chat from the drawer.
* **How does drawing stay in sync on different screen sizes?** The canvas has a fixed 800×600 logical size; mouse positions are converted to it before being sent.
* **How do undo/redo work?** The server keeps a list of strokes. Undo moves the last stroke to a redo stack and re-sends the list; every browser redraws from it.
* **How are passwords stored?** Hashed with bcrypt – never in plain text. Login returns a JWT token kept in `localStorage`.
* **How are turns rotated?** At the start of each round the server builds a queue of the players; each turn takes the next one off the queue.
