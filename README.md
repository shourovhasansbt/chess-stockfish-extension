# Chess Stockfish Analyzer — Chrome Extension (Windows)

Analyzes chess positions with **Stockfish 19 (lite-single, WASM)**. Fully offline — no data leaves your computer.

Developed by **Md Shourov Mia**.

## Features

1. **Chess.com board analysis** — open any Chess.com board and the extension reads the position, draws a green arrow for the best move, highlights the from/to squares, and shows a panel (bottom-right) with a big evaluation bar, the best move, evaluation, depth, and principal variation. It re-analyzes automatically after every move, for **both White and Black** — the panel says whose turn it is ("White to move" / "Black to move") before the best move. The side to move is detected from several board signals (last-move highlight, active clock, move list, and the move just played), and a search for the previous position is stopped as soon as the position changes so the new side's move is not missed.
2. **Piece-wise analysis** — click any piece of the side to move, on the Chess.com board or in the popup, and the extension analyzes **every legal move of that piece** with Stockfish: a table shows each move, its evaluation, and how much it loses versus the piece's best move (marked **Best** and highlighted). Faint arrows show all the piece's moves, a green arrow its best move; click a row in the table to see that move's arrow. Click the piece again (or an empty square on Chess.com) to go back to the normal best-move view.
3. **Board in the popup** — click the extension icon to see the current position on a board with a big horizontal evaluation bar on top (White/Black labels and the score in the middle), the best-move arrow, coordinates, and a Flip button.
4. **FEN analysis** — paste any FEN in the popup and click **Analyze FEN**. The board shows the position with the best-move arrow, evaluation, and best line. **Start position** loads the initial position.
5. **PGN game analysis** — paste a full PGN and click **Analyze PGN**. Every position is analyzed move by move (depth up to 16 for speed, with a progress bar and Cancel button). The move list shows each move with its evaluation and a mark:
   - **✓** best move
   - **?!** inaccuracy (80+ centipawns lost)
   - **?** mistake (150+ centipawns lost)
   - **??** blunder (300+ centipawns lost)
   
   A summary counts blunders/mistakes/inaccuracies for White and Black. Click any move in the list (or use the |< < > >| buttons / arrow keys) to view that position on the board with the engine's best move for it. If a move was a mistake, the panel tells you what the best move was.
6. **Settings** — enable/disable toggle and a depth slider (8–26, default 18).

All evaluations are from White's perspective (+ means White is better, M3 means White mates in 3, -M3 means Black mates in 3).

## Install (Windows Chrome / Edge / Brave)

1. Unzip `chess-stockfish-extension.zip` to a folder (for example `Documents\chess-stockfish-extension`). Keep the folder — deleting it removes the extension.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select the unzipped folder.
5. Pin the extension icon if you want quick access to the popup board.

To update later, replace the folder contents and click the reload icon on `chrome://extensions`.

## Publishing (optional)

For your own use, publishing is not required — **Load unpacked** is enough. To publish for everyone, use the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) (upload the zip for review).

## Notes and limitations

- On Chess.com, castling rights are inferred from king/rook home squares and en passant is not detected, so in rare positions the analysis can be slightly off. FEN and PGN analysis are exact.
- PGN variations, comments, and NAGs are ignored; the main line is analyzed. A `[FEN "..."]` header is supported for games that do not start from the initial position.
- The engine runs locally in your browser (single thread, 64 MB hash), so higher depth takes longer.

## Fair play warning

Use this for analysis, puzzles, and learning only. Using an engine during live rated games breaks Chess.com fair-play rules and can get your account banned.
